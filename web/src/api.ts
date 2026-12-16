import { requestState, takeInitialRequest } from './initialState';
import { syncTrafficClock } from './clock';
import { assertStateV2, sequenceAction, validNode, validPacket, validStatus } from './state';
import type {
  HelloV2,
  NodeEventV2,
  PacketEventV2,
  ResetV2,
  StateV2,
  StatusEventV2
} from './types';

function validatedState({ body, date, received, requested }: Awaited<ReturnType<typeof requestState>>): StateV2 {
  assertStateV2(body);
  syncTrafficClock(date, received, requested);
  return body;
}

export async function fetchState(signal?: AbortSignal): Promise<StateV2> {
  const response = await requestState(signal);
  if (signal?.aborted) throw signal.reason;
  return validatedState(response);
}

export async function takeInitialState(): Promise<StateV2> {
  const snapshot = validatedState(await takeInitialRequest());
  performance.mark('cartolite:state');
  return snapshot;
}

export interface LiveFeedHandlers {
  onConnection(connected: boolean): void;
  onNode(event: NodeEventV2): void;
  onPacket(event: PacketEventV2, replayed: boolean): void;
  onStatus(event: StatusEventV2): void;
  recover(signal: AbortSignal): Promise<StateV2>;
  onError(error: Error): void;
}

// A visibility recovery may finish before the platform's delayed wake signal.
const RESUME_HANDSHAKE_MS = 1_000;

export class LiveFeed {
  #source?: EventSource;
  #handshakeUntil = 0;
  #wakeCheck?: number;
  #bootId: string;
  #seq: number;
  #replayThrough = 0;
  #recovering?: Promise<void>;
  #recoveryAbort?: AbortController;
  #recoveryTimer?: number;
  #recoveryFailures = 0;
  #stopped = false;
  #suspended = false;

  readonly #handlers: LiveFeedHandlers;

  constructor(initial: StateV2, handlers: LiveFeedHandlers) {
    this.#handlers = handlers;
    this.#bootId = initial.bootId;
    this.#seq = initial.seq;
  }

  start(): void {
    if (this.#source || this.#stopped || this.#recovering || this.#recoveryTimer !== undefined) return;
    this.#suspended = document.hidden;
    document.addEventListener('visibilitychange', this.#visibilityChanged);
    window.addEventListener('pagehide', this.#pageHidden);
    window.addEventListener('pageshow', this.#pageShown);
    this.#connect();
  }

  stop(): void {
    this.#stopped = true;
    this.#cancelRecovery();
    document.removeEventListener('visibilitychange', this.#visibilityChanged);
    window.removeEventListener('pagehide', this.#pageHidden);
    window.removeEventListener('pageshow', this.#pageShown);
    if (this.#recoveryTimer !== undefined) window.clearTimeout(this.#recoveryTimer);
    this.#recoveryTimer = undefined;
    this.#closeSource();
  }

  resume(): Promise<void> {
    const source = this.#source;
    const remaining = this.#handshakeUntil - performance.now();
    if (source && source.readyState === EventSource.CONNECTING && remaining > 0) {
      // Let the fresh cursor connect. Repeated wakeups cannot extend the
      // deadline, and a stalled handshake gets one recovery at the deadline.
      this.#wakeCheck ??= window.setTimeout(() => {
        this.#wakeCheck = undefined;
        if (this.#source === source && source.readyState !== EventSource.OPEN) void this.#requestRecovery();
      }, Math.ceil(remaining));
      return Promise.resolve();
    }
    return this.#requestRecovery();
  }

  #endHandshake(): void {
    this.#handshakeUntil = 0;
    if (this.#wakeCheck !== undefined) window.clearTimeout(this.#wakeCheck);
    this.#wakeCheck = undefined;
  }

  // A cached page can get pagehide before visibilitychange, and can be
  // restored in either order. Exactly one transition owns the fresh cursor.
  #pageHidden = (event: PageTransitionEvent): void => {
    if (event.persisted) this.#suspend();
  };

  #pageShown = (event: PageTransitionEvent): void => {
    if (event.persisted) this.#visibilityChanged();
  };

  #visibilityChanged = (): void => {
    if (document.hidden) this.#suspend();
    else if (this.#suspended) {
      this.#suspended = false;
      void this.#requestRecovery();
    }
  };

  #suspend(): void {
    if (this.#suspended) return;
    this.#suspended = true;
    this.#cancelRecovery();
    // Rendering/audio are already paused by each view. Stop their data work as
    // well: a fresh snapshot on return replaces the hidden interval, silently.
    if (this.#recoveryTimer !== undefined) window.clearTimeout(this.#recoveryTimer);
    this.#recoveryTimer = undefined;
    this.#closeSource();
  }

  #connect(recovered = false): void {
    if (this.#source || this.#stopped || this.#suspended || document.hidden) return;
    this.#replayThrough = this.#seq;
    const cursor = new URLSearchParams({ bootId: this.#bootId, after: String(this.#seq) });
    const source = new EventSource(`/api/events?${cursor.toString()}`, { withCredentials: true });
    this.#source = source;
    this.#handshakeUntil = recovered ? performance.now() + RESUME_HANDSHAKE_MS : 0;
    const current = (): boolean => this.#source === source && !this.#recovering && !this.#stopped && !document.hidden;
    source.onopen = () => {
      if (!current()) return;
      this.#endHandshake();
      this.#recoveryFailures = 0;
      this.#handlers.onConnection(true);
    };
    source.onerror = () => {
      if (!current()) return;
      const waitingForWake = this.#wakeCheck !== undefined;
      this.#endHandshake();
      this.#handlers.onConnection(false);
      // Native retries stop after a refused stream (for example an HTTP 503).
      if (source.readyState === EventSource.CLOSED) {
        this.#closeSource();
        this.#recoveryFailures += 1;
        this.#scheduleRecovery();
      } else if (waitingForWake) {
        void this.#requestRecovery();
      }
    };
    source.addEventListener('hello', (event) => { if (current()) this.#handleHello(event); });
    source.addEventListener('node', (event) => {
      if (current()) this.handleSequenced<NodeEventV2>(event, this.#handlers.onNode, event => validNode(event.node));
    });
    source.addEventListener('packet', (event) => {
      if (current()) this.handleSequenced<PacketEventV2>(event, packet => this.#handlers.onPacket(packet, packet.seq <= this.#replayThrough), validPacket);
    });
    source.addEventListener('status', (event) => {
      if (current()) this.handleSequenced<StatusEventV2>(event, this.#handlers.onStatus, event => validStatus(event.status));
    });
    source.addEventListener('reset', (event) => { if (current()) this.#handleReset(event); });
  }

  #closeSource(): void {
    this.#endHandshake();
    const source = this.#source;
    this.#source = undefined;
    source?.close();
    this.#handlers.onConnection(false);
  }

  #handleHello(raw: Event): void {
    try {
      const hello = parseEvent<HelloV2>(raw);
      if (!hello || !Number.isSafeInteger(hello.seq) || hello.seq < 0 || typeof hello.bootId !== 'string' || !hello.bootId) {
        throw new Error('invalid stream hello');
      }
      if (hello.bootId !== this.#bootId) {
        void this.#requestRecovery();
      } else {
        // A hello precedes each initial connection and native reconnect replay.
        this.#replayThrough = hello.seq;
      }
    } catch (error) {
      this.#report(error);
      void this.#requestRecovery();
    }
  }

  #handleReset(raw: Event): void {
    try {
      const reset = parseEvent<ResetV2>(raw);
      if (!reset || !Number.isSafeInteger(reset.seq) || reset.seq < 0
        || typeof reset.bootId !== 'string' || !reset.bootId) throw new Error('invalid stream reset');
      if (reset.bootId !== this.#bootId || reset.seq >= this.#seq) void this.#requestRecovery();
    } catch (error) {
      this.#report(error);
      void this.#requestRecovery();
    }
  }

  private handleSequenced<T extends { seq: number }>(raw: Event, apply: (event: T) => void, valid: (event: T) => boolean): void {
    try {
      const event = parseEvent<T>(raw);
      if (!event || !Number.isSafeInteger(event.seq) || event.seq < 1 || !valid(event)) {
        throw new Error('invalid live event');
      }
      const action = sequenceAction(this.#seq, event.seq);
      if (action === 'duplicate') return;
      if (action === 'gap') {
        void this.#requestRecovery();
        return;
      }
      this.#seq = event.seq;
      apply(event);
    } catch (error) {
      this.#report(error);
      void this.#requestRecovery();
    }
  }

  #cancelRecovery(): void {
    this.#recoveryAbort?.abort();
    this.#recoveryAbort = undefined;
    this.#recovering = undefined;
  }

  #requestRecovery(): Promise<void> {
    if (this.#stopped || this.#suspended || document.hidden) return Promise.resolve();
    if (this.#recovering) return this.#recovering;
    if (this.#recoveryTimer !== undefined) window.clearTimeout(this.#recoveryTimer);
    this.#recoveryTimer = undefined;
    this.#closeSource();
    const controller = new AbortController();
    this.#recoveryAbort = controller;
    let recovered = false;
    let recovery!: Promise<void>;
    recovery = Promise.resolve()
      .then(() => {
        if (!controller.signal.aborted) return this.#handlers.recover(controller.signal);
        return undefined;
      })
      .then((snapshot) => {
        if (!snapshot || controller.signal.aborted) return;
        this.#bootId = snapshot.bootId;
        this.#seq = snapshot.seq;
        recovered = true;
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        this.#recoveryFailures += 1;
        this.#report(error);
      })
      .finally(() => {
        if (this.#recovering !== recovery) return;
        this.#recovering = undefined;
        this.#recoveryAbort = undefined;
        if (this.#stopped) return;
        if (recovered) this.#connect(true);
        else this.#scheduleRecovery();
      });
    this.#recovering = recovery;
    return recovery;
  }

  #scheduleRecovery(): void {
    if (this.#stopped || this.#suspended || document.hidden || this.#recoveryTimer !== undefined) return;
    const delay = Math.min(10_000, 500 * (2 ** Math.min(this.#recoveryFailures, 5)));
    this.#recoveryTimer = window.setTimeout(() => {
      this.#recoveryTimer = undefined;
      void this.#requestRecovery();
    }, delay);
  }

  #report(error: unknown): void {
    this.#handlers.onError(error instanceof Error ? error : new Error(String(error)));
  }
}

function parseEvent<T>(event: Event): T {
  if (!(event instanceof MessageEvent) || typeof event.data !== 'string') {
    throw new Error('invalid event stream message');
  }
  return JSON.parse(event.data) as T;
}
