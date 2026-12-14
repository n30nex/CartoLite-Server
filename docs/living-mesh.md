# Living Mesh

[Delivery roadmap](roadmap.md) · Planned · 14 December 2026

Follow a packet across the mesh, revisit a recent event and get back to live traffic in one tap. The proposed targets are Canada **0.40.0** and Worldwide **0.30.0**. Each edition gets its own preview before release. These are design decisions for future work. No preview, benchmark result or release is implied.

Use the concepts as visual guidance. Give the packet the brightest mark, let quieter connections recede and keep controls near the edges. Retain the three destinations, shared picker and current keyboard shortcuts. Globe is a Map mode. Chase belongs in Follow. Leave out a separate spectator page, free flight, exports and a command shell.

## First demo

1. **Live.** Feed a synthetic three-hop event into a quiet map. Open its notice in Events. Show the category, event time and confirmed hops. Keep the camera still until the viewer selects Chase.
2. **Chase · Delayed.** Fly behind and above the packet. Show the original time, current age, endpoints and hop number. Allow 2–4 seconds per hop. Stop at the last confirmed endpoint. Repeat with a missing middle hop and verify the camera never crosses the gap.
3. **Go live.** Deliver additional events during Chase. Show a quiet count of new arrivals. Return directly to the current scene without replaying a backlog of sounds, notices or camera moves.

Use this sequence for the first renderer comparison, then repeat it with the actual drawer and timeline. A packet’s screen position, height and animation duration illustrate a reported connection. They cannot establish its physical trajectory or propagation time.

## 1 · Preview and GPU comparison

Give each edition a clearly labelled preview on a separate origin with independent storage and synthetic traffic. Keep production feeds, credentials and operator data out of the demo. Preserve the shipping renderer as the baseline.

- Run the same fixture, camera path, viewport, pixel ratio and effects through the existing WebGL2 renderer and a WebGPU prototype. Keep the same packet clock and geometry. Retain the Canvas2D effects fallback.
- Target 60 FPS on a representative desktop. Record adapter, browser, quality, startup time, CPU and GPU work, memory, input latency, missed frames and median, p95 and p99 frame times over repeated runs. Include terrain, overlays and compositing.
- Choose the simpler path if results are close. Record unsupported adapters explicitly. A software-only comparison leaves the hardware decision open.
- Start new desktop profiles at High. Adapt mobile effects to the available resources. Respect saved preferences and reduced motion. Reduce decoration before compromising legibility, packet delivery or timing.

## 2 · Replay and Events

Keep one rolling buffer per tab for up to **15 minutes** of sanitized public events observed during this session. Carry it across supported views in that tab. Bound time, entries and bytes, expire entries even when paused, show the actual available interval and clear it at session end. Keep the existing server retention, checkpoint and traffic API unchanged. Exclude persistent history, cross-tab traffic sharing and file or video export.

| State | What the viewer sees |
| --- | --- |
| Live | New activity can trigger normal motion, opted-in audio and notifications. Reconnect catch-up updates current state silently. |
| Replay | A labelled timeline shows event density, recorded timing and distance from live. Scrubbing updates Events, counts, highlights and optional Activity together. Use captured endpoint positions when available. |
| Chase | A separate presentation clock makes the selected route readable. Keep time and delay visible. Continue receiving live activity quietly while the tab is visible. |
| Hidden or disconnected | Keep the existing background feed shutdown. Mark unavailable intervals, expired data and interruptions. Never fill gaps from an aggregate snapshot. |

Enable small in-app notifications by default, with a rolling Events drawer. Coalesce bursts, show one notice at a time, deduplicate and allow category muting. Link an event to its place on the timeline. Use precise wording such as “first seen this session” for station discovery. Do not request system notification permission. Test empty, busy, disconnected and recovering states.

## 3 · Vector Chase and packet motion

Use a level horizon, shaded vector terrain, simple polygon buildings and an unobstructed core. The photographic Dusk treatment is out of scope. Offer Chase on eligible event rows and in Follow. Keep Hold, Next, Exit and Go live accessible. Manual navigation stops tracking.

Keep ordinary Follow’s ten-second dwell, scopes and ignored nodes. A six-hop Chase can last 12–24 seconds. Give it its own timer. End at any discontinuity and never connect unrelated reports. Observer-only events pulse at one location without a Chase action. Test sharp turns, missing terrain, the date line, reduced motion and quiet periods.

| Packet kind | Visual cue |
| --- | --- |
| Advert | Expanding emerald pulse |
| Trace | Gold tracer with a spark at each confirmed relay |
| Text | Magenta core with a fine particle tail |
| ACK | Short cyan double flash |
| Control | Violet waveform along the confirmed link |

Change station marks from simple distant dots to detailed symbols at close zoom. Limit simultaneous bursts, glow and rings. Preserve direction and category under load. Pair colour with symbols and labels, including static cues for reduced motion.

## 4 · Midnight Map and Globe

Use indigo relief, dark water and readable labels for Midnight Cartography. Add Globe within Map and restore the previous flat camera on exit. Load optional assets on demand. Give the viewer separate switches for daylight, terrain lighting and shadows, haze, stars, atmospheric glow, water reflections and city lights where data permits. Keep the map usable if any source is unavailable.

Keep changing node and link brightness behind the Activity toggle. Distinguish settlement lights, recent activity and confirmed links. Preserve geographic separation and avoid suggesting RF coverage. Verify daylight transitions, poles, far-side occlusion, date-line crossings and the first flat frame with the globe disabled.

## 5 · Netgraph and Terminal

- **Netgraph.** Offer Deep Space, Neural and Hologram over the same geographic layout. Allow slight movement within stable groups. Settle nodes during inspection. Keep dragged regions, spacing, camera, selection, neighbour focus and hit targets aligned across environments.
- **Terminal.** Add character trails and relay bursts, phosphor persistence, adjustable scanlines, curvature, bloom, retro palettes and BBS-style notices. Make the first-entry boot sequence skippable and dial-up sound opt-in. Keep slash mapped to Find.
- **Shared controls.** Keep one sheet open at a time. Check keyboard focus, touch targets, enlarged text, narrow screens, short landscape, muted sound, English and French controls. Preserve the selected station and supported appearance settings when switching views.

## 6 · Paired release review

Compare both previews with their released baselines using identical synthetic scenes. Resolve feedback before promoting either candidate. Preserve feature parity while respecting each edition’s branding, geography and installation choices.

- Recheck 4,000 stations and 7,000 links, dense bursts, 15-minute eviction, idle rendering, repeated memory use, full-day operation, background recovery and graphics context loss.
- Repeat blocked-tile and full-render measurements on mobile WebKit. The single Worldwide 0.21.0 sample showed the first mesh at 386 ms and the complete station layer at 3.07 s. Compare multiple runs before drawing conclusions.
- Check 320 px layouts, phones and desktop hardware. Run automated builds, tests and browser captures in GitHub Actions with synthetic fixtures. Record physical-device results separately from emulation.
- Review the exact candidate, keep existing gates, promote tested digests without rebuilding and verify rollback independently for each edition. Record the paired changes, manifest and observed results in the [delivery roadmap](roadmap.md).

**Worldwide.** Keep neutral branding, global grid regions, optional exact region filtering and operator page choices. Map and Netgraph remain the defaults and Terminal stays optional. Verify the key-free default and optional operator-supplied map configuration. Test anonymous pulls, clean Compose installs, upgrades and checkpoint persistence on native AMD64 and ARM64. Community operators choose when to upgrade.

## Where to start in the code

Both editions already distinguish reconnect catch-up in [the feed client](../web/src/api.ts) and the [Map](../web/src/main.ts) and [Netgraph](../web/src/netgraph/main.ts) packet handlers. Reuse the [public event types](../web/src/types.ts). Keep the session timeline separate from [Follow’s single pending item](../web/src/liveFollow.ts).

Compare [the current effects renderer](../web/src/gpuEffects.ts) with the prototype. Extend the existing [animation](../web/e2e/animation-performance.spec.ts), [first paint](../web/e2e/first-paint.spec.ts) and [long-session](../web/e2e/long-session.spec.ts) checks.
