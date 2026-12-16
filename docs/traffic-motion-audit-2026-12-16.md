# Traffic and motion audit · Worldwide

16 December 2026 · Review baseline 0.21.0 (`1947e9ba`) · Proposed patch

## What a viewer should see

A line records a supported connection between two known stations. A moving dot shows a newly received event in its reported direction. A point by itself means the observer heard the packet. Timings are illustrative. A line is neither an RF coverage claim nor a measured trajectory.

## Findings and changes

| Priority | Area | Finding | Patch |
| --- | --- | --- | --- |
| High | Wire decoder | An ordinary direct path describes remaining instructions. TRACE stores signal samples in the path field. Treating either as a list of relays could invent links. | Show ordinary direct traffic at a positioned observer only. For direct TRACE, use the number of samples to take the corresponding prefix of the planned relay list. Never draw an unsampled suffix or interpret a signal byte as a station. |
| High | Resolution | A regional observation could pass locally while the public alias had a different role or position. | Require both regional and displayed evidence to pass the existing gates. Reject ambiguous forwarders and repeat prefixes. Preserve the TRACE distance exception. |
| High | Client state | A reversed packet could rewrite historical geometry. A reused link ID could silently move to different endpoints. | Validate a whole packet before updating any link. Preserve the first aggregate orientation and animate the actual event direction. Skip identical node redraws while advancing the cursor. |
| High | Live playback | A hidden projection or a gap between segments could appear as a connecting trail, relay response, sound or long-distance cue. A recovery snapshot could leave previous activity running. | Separate disconnected sections. Respect hidden samples and original hop offsets. Clear old motion, notes and Follow subjects on snapshot replacement. Park effects for back-forward cache suspension. |
| Medium | Ingest and retention | Invalid envelopes could refresh observers. Bulk expiry repeated alias lookups and replay flushed each event separately. | Validate input before observer updates, reuse opaque IDs, rebuild affected aliases together and flush replay in batches of 32. Preserve the live event order. |
| Medium | Map and audio | Hidden history still scheduled geometry work. Route projection and trail work repeated across frames. | Retain dirty link IDs and refresh history when enabled. Keep live packets and visible heat data independent. Reuse projection work and avoid unnecessary GPU allocation. |
| Medium | Netgraph | The first packets on new links could miss geometry during batching. Delayed frames could lose arrival cues or restart the age of a trail. | Register pending links, use the original timeline for delayed frames and reschedule earlier pending arrivals. Preserve the existing layout. |
| Medium | Terminal | Fractional cell dimensions let effects drift near the bottom-right. A throttled update could lose the final frame. | Match the rendered grid and ensure the final sample is painted. |
| Polish | Startup and Follow | Abrupt handoffs and repeated writes to live status text distracted from the network. | Reveal the painted scene over 180 ms. Retire a mobile preview over 140 ms only after handoff, immediately on input. Introduce the next subject over 160 ms. Skip transitions when hidden, on reduced motion, Minimal or battery saver. Update countdown text only when it changes. |

The wire interpretation follows [MeshCore forwarding](https://github.com/meshcore-dev/MeshCore/blob/main/src/Mesh.cpp#L38-L103). The public traffic schema remains v2. No raw packet data, new backend history, broker changes or checkpoint migration are required.

## Edition checks

Worldwide retains its exact region allowlist and operator-selected views. The checks use synthetic feeds, including international coordinates. A network wake during a fresh connection allows the handshake up to one second before recovery. The default provider, optional CARTO configuration and Docker installation are unchanged.

## How to verify

1. Review the Actions run on this patch. Go tests cover supported frames, sampled prefixes, ambiguity, missing evidence and replay. Unit tests cover atomic link updates, motion continuity, audio, scene transitions, graph batching and Terminal alignment.
2. Use the synthetic browser journeys on Map, Terminal and Netgraph. Start Follow, queue a second subject and replace the snapshot. Expect one stream, zero old effects, a waiting card and a fresh subject on the next event. Turn history off during traffic, then restore it. New particles must continue throughout.
3. Check first paint with slow tiles, reduced motion, narrow screens and the existing dense fixtures. Compare route counts, frame pacing, startup and memory on the same runner class. A passing budget alone cannot establish a speedup.
4. Before release, confirm feed readiness separately from process health. Check that reconnects advance the cursor, writes continue and the existing image digest is available for rollback.

## Residual risks

- Existing aggregate links have no per-hop provenance. Old evidence ages out of the 24-hour display window unless refreshed. Counts can retain prior observations. A station move can still change where aggregate lines are drawn.
- A broker duplicate flag alone cannot identify an independent observation. Keep replay suppression separate from deduplication.
- The container smoke feed primarily exercises flood traffic. Add paired direct and TRACE cases to the broker-to-browser journey in a later pass. Long-running GPU and memory behaviour still needs a soak on real devices.
