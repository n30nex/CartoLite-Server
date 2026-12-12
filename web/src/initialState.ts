// No imports here. Mobile browsers can start this high-priority request
// without scheduling even one additional module download. Other views only
// reuse the transport and never start a request at module evaluation time.
interface SnapshotResponse {
  body: unknown;
  date: string | null;
  received: number;
  requested: number;
}

export async function requestState(signal?: AbortSignal): Promise<SnapshotResponse> {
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
    if (controller.signal.aborted) throw controller.signal.reason;
    return { body, date: response.headers.get('Date'), received, requested };
  } finally {
    window.clearTimeout(timeout);
    signal?.removeEventListener('abort', cancel);
  }
}

let pending: Promise<SnapshotResponse> | undefined;
let owner: AbortController | undefined;

function start(): Promise<SnapshotResponse> {
  performance.mark('cartolite:request');
  owner = new AbortController();
  window.addEventListener('pagehide', leave);
  return requestState(owner.signal);
}

function leave(event: PageTransitionEvent): void {
  if (!event.persisted) cancelInitialState();
}

export function cancelInitialState(): void {
  window.removeEventListener('pagehide', leave);
  pending = undefined;
  owner?.abort();
}

export async function takeInitialRequest(): Promise<SnapshotResponse> {
  // The dev server doesn't inject the production head tag.
  const request = pending ?? (!owner && start());
  pending = undefined;
  if (!request) throw new Error('Initial network request already consumed');
  try {
    const response = await request;
    if (owner?.signal.aborted) throw owner.signal.reason;
    return response;
  } finally {
    window.removeEventListener('pagehide', leave);
  }
}

if (typeof document !== 'undefined' && document.querySelector('script[data-request-mesh]')) {
  pending = start();
  // Observe early rejection while the renderer downloads. The view still
  // receives the original failure and offers a retry.
  void pending.catch(() => {});
}
