import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchState, LiveFeed, type LiveFeedHandlers } from './api';
import type { PacketEventV2, StateV2 } from './types';

const initial: StateV2 = {
  schemaVersion: 2,
  bootId: 'boot-a',
  seq: 7,
  serverTime: 1,
  status: { feed: 'connected', activity: 'active', dropped: 0, version: '0.4.0', gitSha: 'abc' },
  map: { center: [-96, 56], zoom: 3.4 },
  nodes: [],
  routes: []
};

class MockEventSource extends EventTarget {
  static instances: MockEventSource[] = [];
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  readyState = 0;
  readonly url: string;
  readonly withCredentials: boolean;
  closed = false;
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  constructor(url: string | URL, init?: EventSourceInit) {
    super();
    this.url = String(url);
    this.withCredentials = init?.withCredentials ?? false;
    MockEventSource.instances.push(this);
  }

  close(): void {
    this.closed = true;
  }

  send(type: string, data: unknown): void {
    this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data) }));
  }
}

describe('LiveFeed recovery', () => {
  beforeEach(() => {
    MockEventSource.instances = [];
    vi.stubGlobal('EventSource', MockEventSource);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('parks a cached page without visibility events and recovers once across duplicate wakeups', async () => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const recover = vi.fn(async () => ({ ...initial, seq: 45 }));
    const onPacket = vi.fn();
    const feed = new LiveFeed(initial, handlers({ recover, onPacket }));
    feed.start();
    const first = MockEventSource.instances[0]!;
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    expect(first.closed).toBe(true);
    first.send('packet', observerPacket(8));
    await feed.resume();
    expect(recover).not.toHaveBeenCalled();
    expect(onPacket).not.toHaveBeenCalled();
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    await settle();
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    await settle();
    expect(recover).toHaveBeenCalledOnce();
    expect(MockEventSource.instances).toHaveLength(2);
    expect(MockEventSource.instances[1]?.url).toBe('/api/events?bootId=boot-a&after=45');
    feed.stop();
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    await settle();
    expect(recover).toHaveBeenCalledOnce();
  });

  it('suspends background ingestion and coalesces visibility/online recovery', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const onPacket = vi.fn();
    const recover = vi.fn(async () => ({ ...initial, seq: 40 }));
    const feed = new LiveFeed(initial, handlers({ onPacket, recover }));
    feed.start();
    const first = MockEventSource.instances[0]!;
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(first.closed).toBe(true);
    for (let seq = 8; seq < 40; seq++) first.send('packet', observerPacket(seq));
    await feed.resume();
    expect(onPacket).not.toHaveBeenCalled();
    expect(recover).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await feed.resume();
    expect(recover).toHaveBeenCalledTimes(1);
    expect(MockEventSource.instances).toHaveLength(2);
    const current = MockEventSource.instances[1]!;
    expect(current.url).toBe('/api/events?bootId=boot-a&after=40');
    current.send('hello', { bootId: 'boot-a', seq: 41 });
    current.send('packet', observerPacket(41));
    current.send('packet', observerPacket(42));
    expect(onPacket.mock.calls.map(([packet, replay]) => [packet.seq, replay])).toEqual([[41, true], [42, false]]);
    feed.stop();
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(MockEventSource.instances).toHaveLength(2);
  });

  it('keeps the fresh stream when an online signal follows a completed visibility recovery', async () => {
    vi.useFakeTimers();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const recover = vi.fn(async () => ({ ...initial, seq: 40 }));
    const feed = new LiveFeed(initial, handlers({ recover }));
    feed.start();
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    const fresh = MockEventSource.instances[1]!;
    await vi.advanceTimersByTimeAsync(180);
    await feed.resume();
    await feed.resume();
    expect(fresh.closed).toBe(false);
    fresh.readyState = MockEventSource.OPEN;
    fresh.onopen?.(new Event('open'));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(recover).toHaveBeenCalledOnce();
    expect(MockEventSource.instances).toHaveLength(2);
    feed.stop();
  });

  it('bounds wakeups by a single deadline and cancels the check on stop', async () => {
    vi.useFakeTimers();
    const recover = vi.fn(async () => initial);
    const feed = new LiveFeed(initial, handlers({ recover }));
    feed.start();
    await feed.resume();
    const stalled = MockEventSource.instances[1]!;
    await feed.resume();
    await vi.advanceTimersByTimeAsync(999);
    await feed.resume();
    expect(stalled.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(stalled.closed).toBe(true);
    expect(recover).toHaveBeenCalledTimes(2);
    await feed.resume();
    feed.stop();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(recover).toHaveBeenCalledTimes(2);
  });

  it('recovers promptly when a fresh stream fails during a delayed wakeup', async () => {
    vi.useFakeTimers();
    const recover = vi.fn(async () => initial);
    const feed = new LiveFeed(initial, handlers({ recover }));
    feed.start();
    await feed.resume();
    const fresh = MockEventSource.instances[1]!;
    await feed.resume();
    fresh.onerror?.(new Event('error'));
    await settle();
    expect(fresh.closed).toBe(true);
    expect(recover).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(recover).toHaveBeenCalledTimes(2);
    feed.stop();
  });

  it('defers hidden startup and cancels retry work until the page is visible', async () => {
    vi.useFakeTimers();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    const recover = vi.fn(async () => ({ ...initial, seq: 40 }));
    const feed = new LiveFeed(initial, handlers({ recover }));
    feed.start();
    expect(MockEventSource.instances).toHaveLength(0);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    const source = MockEventSource.instances[0]!;
    source.readyState = MockEventSource.CLOSED;
    source.onerror?.(new Event('error'));
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(recover).toHaveBeenCalledTimes(1);
    expect(MockEventSource.instances).toHaveLength(1);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(recover).toHaveBeenCalledTimes(2);
    expect(MockEventSource.instances).toHaveLength(2);
    feed.stop();
  });

  it('cancels in-flight recovery on hide and ignores late failures after a new resume', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    let reject!: (reason: Error) => void;
    const recover = vi.fn((_signal: AbortSignal) => Promise.resolve({ ...initial, seq: 51 }))
      .mockImplementationOnce(() => new Promise<StateV2>((_, fail) => { reject = fail; }));
    const onError = vi.fn();
    const feed = new LiveFeed(initial, handlers({ recover, onError }));
    feed.start();
    const first = feed.resume();
    await settle();
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(recover.mock.calls[0]![0].aborted).toBe(true);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await feed.resume();
    reject(new Error('stale'));
    await first;
    expect(onError).not.toHaveBeenCalled();
    expect(MockEventSource.instances).toHaveLength(2);
    expect(MockEventSource.instances[1]?.url).toBe('/api/events?bootId=boot-a&after=51');
    feed.stop();
  });

  it('does not reopen a stream if snapshot recovery finishes while hidden', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    let resolve!: (snapshot: StateV2) => void;
    const recover = vi.fn(() => new Promise<StateV2>(done => { resolve = done; }));
    const feed = new LiveFeed(initial, handlers({ recover }));
    feed.start();
    const recovering = feed.resume();
    await settle();
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    resolve({ ...initial, seq: 40 });
    await recovering;
    expect(MockEventSource.instances).toHaveLength(1);
    feed.stop();
  });

  it.each([
    ['node coordinates', 'node', { seq: 8, node: { id: 'bad', label: 'Bad', lat: null, lng: 0, role: 'repeater', observer: false, lastSeen: 1 } }],
    ['node role', 'node', { seq: 8, node: { id: 'bad', label: 'Bad', lat: 43, lng: -80, role: 'invalid', observer: false, lastSeen: 1 } }],
    ['packet kind', 'packet', { ...observerPacket(8), payloadType: 'decoded text' }],
    ['observer position', 'packet', { ...observerPacket(8), observer: { id: 'bad', label: 'Bad', lat: 999, lng: 0 } }],
    ['partial segment', 'packet', { seq: 8, id: 'bad', at: 1, payloadType: 'Text', mode: 'route', segments: [{ routeId: 'r', fromId: 'a' }] }],
    ['status', 'status', { seq: 8, status: { ...initial.status, activity: 'unknown' } }],
    ['sequence', 'packet', { ...observerPacket(8), seq: '8' }],
    ['reset cursor', 'reset', { bootId: initial.bootId, seq: 'invalid' }],
  ])('recovers malformed %s before applying it', async (_label, kind, event) => {
    const callbacks = handlers({ recover: vi.fn(async () => ({ ...initial, seq: 50 })) });
    const feed = new LiveFeed(initial, callbacks); feed.start();
    const source = MockEventSource.instances[0]!;
    source.send(kind as string, event);
    expect(source.closed).toBe(true);
    expect(callbacks.onNode).not.toHaveBeenCalled();
    expect(callbacks.onPacket).not.toHaveBeenCalled();
    expect(callbacks.onStatus).not.toHaveBeenCalled();
    await settle();
    expect(callbacks.onError).toHaveBeenCalledTimes(1);
    expect(callbacks.recover).toHaveBeenCalledTimes(1);
    expect(MockEventSource.instances[1]?.url).toBe('/api/events?bootId=boot-a&after=50');
    feed.stop();
  });

  it('closes the stream during recovery, ignores stale events, and reconnects from the snapshot cursor', async () => {
    let resolveRecovery!: (state: StateV2) => void;
    const snapshot = { ...initial, bootId: 'boot-b', seq: 20 };
    const recovery = new Promise<StateV2>((resolve) => { resolveRecovery = resolve; });
    const onPacket = vi.fn();
    const recover = vi.fn(() => recovery);
    const feed = new LiveFeed(initial, handlers({ onPacket, recover }));
    feed.start();
    const first = MockEventSource.instances[0];
    expect(first).toBeDefined();
    expect(first?.url).toBe('/api/events?bootId=boot-a&after=7');

    first?.send('packet', observerPacket(9));
    expect(first?.closed).toBe(true);
    first?.send('packet', observerPacket(8));
    await settle();
    expect(recover).toHaveBeenCalledTimes(1);
    expect(onPacket).not.toHaveBeenCalled();

    resolveRecovery(snapshot);
    await settle();
    expect(MockEventSource.instances).toHaveLength(2);
    const second = MockEventSource.instances[1];
    expect(second?.url).toBe('/api/events?bootId=boot-b&after=20');
    second?.send('hello', { bootId: 'boot-b', seq: 25 });
    for (let seq = 21; seq <= 26; seq += 1) second?.send('packet', observerPacket(seq));

    expect(recover).toHaveBeenCalledTimes(1);
    expect(onPacket).toHaveBeenCalledTimes(6);
    expect(onPacket).toHaveBeenCalledWith(expect.objectContaining({ seq: 26 }), false);
    feed.stop();
  });

  it('backs off a failed snapshot instead of reconnecting into a recovery loop', async () => {
    vi.useFakeTimers();
    const recover = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ ...initial, seq: 30 });
    const onError = vi.fn();
    const feed = new LiveFeed(initial, handlers({ recover, onError }));
    feed.start();
    MockEventSource.instances[0]?.send('packet', observerPacket(9));
    await settle();

    expect(recover).toHaveBeenCalledTimes(1);
    expect(MockEventSource.instances).toHaveLength(1);
    expect(onError).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(999);
    expect(recover).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(recover).toHaveBeenCalledTimes(2);
    expect(MockEventSource.instances).toHaveLength(2);
    feed.stop();
  });

  it('marks catch-up packets for state-only application on initial connection and native reconnect', () => {
    const onPacket = vi.fn();
    const feed = new LiveFeed(initial, handlers({ onPacket }));
    feed.start();
    const source = MockEventSource.instances[0]!;
    source.send('hello', { bootId: initial.bootId, seq: 9 });
    for (const seq of [8, 9, 10]) source.send('packet', observerPacket(seq));
    expect(onPacket.mock.calls.map(call => [call[0].seq, call[1]])).toEqual([[8, true], [9, true], [10, false]]);
    source.onerror?.(new Event('error'));
    source.onopen?.(new Event('open'));
    source.send('hello', { bootId: initial.bootId, seq: 12 });
    for (const seq of [11, 12, 13]) source.send('packet', observerPacket(seq));
    expect(onPacket.mock.calls.slice(3).map(call => [call[0].seq, call[1]])).toEqual([[11, true], [12, true], [13, false]]);
    feed.stop();
  });

  it('recovers when the stream hello cannot establish a trustworthy boot cursor', async () => {
    const recover = vi.fn(async () => ({ ...initial, seq: 8 }));
    const onError = vi.fn();
    const feed = new LiveFeed(initial, handlers({ recover, onError }));
    feed.start();
    const first = MockEventSource.instances[0];

    first?.dispatchEvent(new MessageEvent('hello', { data: '{' }));
    expect(first?.closed).toBe(true);
    await settle();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(recover).toHaveBeenCalledTimes(1);
    expect(MockEventSource.instances[1]?.url).toBe('/api/events?bootId=boot-a&after=8');
    feed.stop();
  });

  it('refreshes a suspended stream once and reconnects from the fresh cursor', async () => {
    let resolveRecovery!: (state: StateV2) => void;
    const recover = vi.fn(() => new Promise<StateV2>((resolve) => { resolveRecovery = resolve; }));
    const feed = new LiveFeed(initial, handlers({ recover }));
    feed.start();
    const first = MockEventSource.instances[0];

    const resumed = feed.resume();
    const duplicateResume = feed.resume();
    await settle();

    expect(first?.closed).toBe(true);
    expect(recover).toHaveBeenCalledTimes(1);
    resolveRecovery({ ...initial, seq: 44 });
    await Promise.all([resumed, duplicateResume]);

    expect(MockEventSource.instances).toHaveLength(2);
    expect(MockEventSource.instances[1]?.url).toBe('/api/events?bootId=boot-a&after=44');
    feed.stop();
  });

  it('backs off refused streams until one opens, while ignoring stale failures', async () => {
    vi.useFakeTimers();
    const recover = vi.fn(async () => ({ ...initial, seq: 44 }));
    const feed = new LiveFeed(initial, handlers({ recover }));
    feed.start();
    const first = MockEventSource.instances[0]!;
    first.readyState = MockEventSource.CLOSED;
    first.onerror?.(new Event('error'));
    first.onerror?.(new Event('error'));
    expect(first.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(999);
    expect(recover).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(recover).toHaveBeenCalledTimes(1);

    const second = MockEventSource.instances[1]!;
    expect(second.url).toBe('/api/events?bootId=boot-a&after=44');
    second.readyState = MockEventSource.CLOSED;
    second.onerror?.(new Event('error'));
    await vi.advanceTimersByTimeAsync(1_999);
    expect(recover).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(recover).toHaveBeenCalledTimes(2);

    const third = MockEventSource.instances[2]!;
    third.onopen?.(new Event('open'));
    third.readyState = MockEventSource.CLOSED;
    third.onerror?.(new Event('error'));
    feed.stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(recover).toHaveBeenCalledTimes(2);
  });

  it('leaves transient reconnects to EventSource and recovers malformed resets', async () => {
    const recover = vi.fn(async () => initial);
    const onConnection = vi.fn();
    const feed = new LiveFeed(initial, handlers({ recover, onConnection }));
    feed.start();
    const source = MockEventSource.instances[0]!;
    source.onerror?.(new Event('error'));
    await settle();
    expect(onConnection).toHaveBeenCalledWith(false);
    expect(source.closed).toBe(false);
    expect(recover).not.toHaveBeenCalled();
    source.dispatchEvent(new MessageEvent('reset', { data: '{' }));
    await settle();
    expect(recover).toHaveBeenCalledTimes(1);
    expect(source.closed).toBe(true);
    feed.stop();
  });
});

describe('state request deadlines', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('aborts a stalled snapshot so recovery can retry', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn((_url, options: RequestInit) => new Promise((_resolve, reject) => {
      options.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true });
    })));
    const request = expect(fetchState()).rejects.toThrow('Live data request timed out');
    await vi.advanceTimersByTimeAsync(15_000);
    await request;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('preserves caller cancellation and clears the deadline after success', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, headers: new Headers(), json: async () => initial });
    vi.stubGlobal('fetch', fetchMock);
    expect(await fetchState()).toEqual(initial);
    expect(vi.getTimerCount()).toBe(0);
    fetchMock.mockImplementationOnce((_url, options: RequestInit) => new Promise((_resolve, reject) => {
      options.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true });
    }));
    const controller = new AbortController();
    const cancelled = expect(fetchState(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await cancelled;
    expect(fetchMock.mock.calls[1]?.[1].signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

function handlers(overrides: Partial<LiveFeedHandlers> = {}): LiveFeedHandlers {
  return {
    onConnection: vi.fn(),
    onNode: vi.fn(),
    onPacket: vi.fn(),
    onStatus: vi.fn(),
    recover: vi.fn(async () => initial),
    onError: vi.fn(),
    ...overrides
  };
}

function observerPacket(seq: number): PacketEventV2 {
  return {
    seq,
    id: `packet-${seq}`,
    at: seq,
    payloadType: 'Advert',
    mode: 'observer',
    observer: { id: 'observer', label: 'Observer', lat: 43.4, lng: -80.3 }
  };
}

async function settle(): Promise<void> {
  for (let index = 0; index < 6; index += 1) await Promise.resolve();
}
