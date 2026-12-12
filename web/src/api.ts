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

export async function fetchState(signal?: AbortSignal): Promise<StateV2> {
  const requested = performance.now();
  const controller = new AbortController();
  const cancel = (): void => controller.abort(signal?.reason);
  if (signal?.aborted) cancel();
  else signal?.addEventListener('abort', cancel, { once: true });
  const timeout = window.setTimeout(() => controller.abort(new Error('Live data request timed out')), 15_000);
  try {
    const response = await fetch('/api/state', {
      cache: 'no-store',
      priority: 'high',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`state request failed (${response.status})`);
    const received = performance.now();
    const body: unknown = await response.json();
    assertStateV2(body);
    if (controller.signal.aborted) throw controller.signal.reason;
    syncTrafficClock(response.headers.get('Date'), received, requested);
    return body;
  } finally {
    window.clearTimeout(timeout);
    signal?.removeEventListener('abort', cancel);
  }
}

export interface LiveFeedHandlers {
  onConnection(connected: boolean): void;
  onNode(event: NodeEventV2): void;
  onPacket(event: PacketEventV2, replayed: boolean): void;
  onStatus(event: StatusEventV2): void;
  recover(signal: AbortSignal): Promise<StateV2>;
  onError(error: Error): void;
}

export class LiveFeed {
  #source?: EventSource;
  #bootId: string;
  #seq: number;
  #replayThrough = 0;
  #recovering?: Promise<void>;
  #recoveryAbort?: AbortController;
  #recoveryTimer?: number;
  #recoveryFailures = 0;
  #stopped = false;

  readonly #handlers: LiveFeedHandlers;

  constructor(initial: StateV2, handlers: LiveFeedHandlers) {
    this.#handlers = handlers;
    this.#bootId = initial.bootId;
    this.#seq = initial.seq;
  }

  start(): void {
    if (this.#source || this.#stopped || this.#recovering || this.#recoveryTimer !== undefined) return;
    document.addEventListener('visibilitychange', this.#visibilityChanged);
    this.#connect();
  }

  stop(): void {
    this.#stopped = true;
    this.#cancelRecovery();
    document.removeEventListener('visibilitychange', this.#visibilityChanged);
    if (this.#recoveryTimer !== undefined) window.clearTimeout(this.#recoveryTimer);
    this.#recoveryTimer = undefined;
    this.#closeSource();
  }

  resume(): Promise<void> {
    return this.#requestRecovery();
  }

  #visibilityChanged = (): void => {
    if (!document.hidden) {
      void this.#requestRecovery();
      return;
    }
    this.#cancelRecovery();
    // Rendering/audio are already paused by each view. Stop their data work as
    // well: a fresh snapshot on return replaces the hidden interval, silently.
    if (this.#recoveryTimer !== undefined) window.clearTimeout(this.#recoveryTimer);
    this.#recoveryTimer = undefined;
    this.#closeSource();
  };

  #connect(): void {
    if (this.#source || this.#stopped || document.hidden) return;
    this.#replayThrough = this.#seq;
    const cursor = new URLSearchParams({ bootId: this.#bootId, after: String(this.#seq) });
    const source = new EventSource(`/api/events?${cursor.toString()}`, { withCredentials: true });
    this.#source = source;
    const current = (): boolean => this.#source === source && !this.#recovering && !this.#stopped && !document.hidden;
    source.onopen = () => {
      if (!current()) return;
      this.#recoveryFailures = 0;
      this.#handlers.onConnection(true);
    };
    source.onerror = () => {
      if (!current()) return;
      this.#handlers.onConnection(false);
      // Native retries stop after a refused stream (for example an HTTP 503).
      if (source.readyState === EventSource.CLOSED) {
        this.#closeSource();
        this.#recoveryFailures += 1;
        this.#scheduleRecovery();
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
    if (this.#stopped || document.hidden) return Promise.resolve();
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
        if (recovered) this.#connect();
        else this.#scheduleRecovery();
      });
    this.#recovering = recovery;
    return recovery;
  }

  #scheduleRecovery(): void {
    if (this.#stopped || document.hidden || this.#recoveryTimer !== undefined) return;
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
