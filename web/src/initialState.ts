import { fetchState } from './api';
import type { StateV2 } from './types';

// Loaded as a small async module in the document head and imported by the
// view. The module registry guarantees one request, regardless of load order.
// No saved topology or speculative EventSource. Recovery always fetches afresh.
performance.mark('cartolite:request');
const controller = new AbortController();
let pending: Promise<StateV2> | undefined = fetchState(controller.signal);
// The renderer may still be downloading when an offline request rejects.
// Keep the original rejection for the view's normal, actionable error state.
void pending.catch(() => {});

function leave(event: PageTransitionEvent): void {
  if (!event.persisted) cancelInitialState();
}
window.addEventListener('pagehide', leave);

export function cancelInitialState(): void {
  window.removeEventListener('pagehide', leave);
  pending = undefined;
  controller.abort();
}

export async function takeInitialState(): Promise<StateV2> {
  const request = pending;
  pending = undefined;
  if (!request) throw new Error('Initial network request already consumed');
  try {
    const snapshot = await request;
    performance.mark('cartolite:state');
    return snapshot;
  } finally {
    window.removeEventListener('pagehide', leave);
  }
}
