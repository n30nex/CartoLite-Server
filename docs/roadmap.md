# CartoLite delivery roadmap

## Living Mesh · Planned

**14 December 2026** · Worldwide **0.30.0** is a proposed target. The current release remains [0.21.0](releases/0.21.0.md). All six phases are planned for isolated previews in Canada and Worldwide before production.

| Phase | Planned work | What to verify in preview |
| --- | --- | --- |
| 1 · Rendering | Compare the existing WebGL2 effects with a WebGPU prototype. | Run the same three-hop Chase on both. Check frame pacing, responsiveness, memory and recovery on hardware. |
| 2 · Replay and Events | Add a 15-minute, tab-only timeline, an Events drawer and grouped in-app notices. | Mark gaps and return to live in one tap without repeating sounds or alerts. |
| 3 · Vector Chase | Track confirmed hops for 2–4 seconds each with an explicit delay indicator and distinct packet effects. | Stop at gaps, respect Follow exclusions and keep ordinary Follow available. |
| 4 · Map and Globe | Refine Midnight Cartography and add an optional Globe within Map. | Toggle environmental effects separately. Reserve changing network brightness for the Activity layer. |
| 5 · Netgraph and Terminal | Offer three graph environments and optional CRT effects. | Preserve geographic groups, station selection, keyboard controls and readability. |
| 6 · Release review | Compare both previews with their released versions. | Verify key-free setup, anonymous pulls, fresh installs and upgrades on AMD64 and ARM64. |

Start with the [first demo and acceptance criteria](living-mesh.md). Keep the public traffic API and server retention unchanged. Record implementation and release evidence separately from this plan.

## Three views · Major redesign

Phase 6 brings the three views together in the [0.21.0 release review](releases/0.21.0.md). It covers station search, live inspection, startup, background recovery and rendering. The [previous art and motion release](releases/0.20.0.md) supplies the comparison scenes. Physical phone checks and a continuous 24-hour soak remain separate field checks.

| Phase | Design and engineering | Evidence required |
| --- | --- | --- |
| 1 · Scopes and geography · 0.16.0 | Put a one-tap Scopes switch directly on the map. Use a compact legend with colour, members and repeat reports. Selecting a row lights every matching point, including secondary memberships, under clusters. Show soft, layered area contours, an off switch, an evidence window, highlight or isolate, share and reversible focus. Move methodology, freshness and uncertainty into a disclosure. | Compare regions with scope activity, duplicate labels, partial and missing evidence, unresolved traffic, empty views, overlap, isolated points, pan, tilt, date line, reload, touch, keyboard, reduced motion and both light and dark land and water. Preserve links, packet timing and signalled membership. |
| 2 · Three destinations · 0.17.0 | Replace desktop tabs with the phone-style current-view picker. Switch directly among Map, Netgraph and Terminal, preserving selected station and supported preferences. Retire Labs, Chronoscope, Firehose, Pachinko and Fly 3D. Remove their menus, page entries, assets, routes, worker and build paths, links from product sites, native intents and install settings. Keep ordinary 3D as a direct control. | Test old bookmarks, Android Back, cold starts, reload, service workers, optional Terminal installs and upgrades from older page lists. Give retired links a documented path back to Map. Inventory and replace every affected smoke test with a three-view check. No hidden retired bundles. |
| 3 · Navigation and typography · 0.18.0 | Keep Find in the upper right with inline results and slash focus. Give Follow, 3D and Sound distinct icon buttons with unmistakable active, held, muted and unavailable states. Keep the bottom bar compact. One anchored popover or safe-area sheet at a time. Put explanations in expandable tips within the active panel. Use short live-region toasts for confirmations and persistent compact controls for recoverable errors. | Walk every control at 320 px, short landscape, desktop and mobile browsers. Check enlarged type, focus return, Escape, gestures, target size, one-handed use, attribution, collisions, status, reconnect, missing tiles, share links, French and long names. Preserve decorative embed behaviour. |
| 4 · Visual layer picker · 0.19.0 | Show actual preview swatches for basemap, terrain, buildings, labels, links, packet effects and colour. Give Netgraph regional layout and routes, and Terminal glyphs, fonts, phosphor and colour, the same grouping, previews, reset and saved state. Keep advanced controls tucked away. Give inspectors a compact hierarchy for freshness, neighbours, link profile, scope evidence and Ignore in Follow. | Exercise every preset and advanced slider in light, night and paper palettes. Verify state and selection across tabs, mobile drawer bounds, keyboard and screen reader operation, disabled controls and blocked storage. No camera reset, extra connection or sound during previews. |
| 5 · Art and motion · 0.20.0 | Make separate OpenAI Image Gen 2 asset sets for Canadian and neutral Worldwide styling. Design individual scalable controls, station marks, cluster counts and legend symbols. Use Canadaverse-inspired particle arcs behind top-left live totals, driven only by received packets. Add fine sparkling tails, directional glints, relay ripples and ground-aligned arrivals to Map and Netgraph, carrying over the clarity of Terminal. | Preserve packet colours and symbols, sharp paths, readable counts and high contrast. Verify restrained reduced motion, automatic quality, paused background tabs, idle GPU, audio scheduling, no generated activity and no imitation of external artwork or data. |
| 6 · Release review · 0.21.0 | Review the complete surface inventory below. Recheck mobile WebKit full render, Netgraph latency, first useful paint and long sessions. Run synthetic captures and comparisons in Actions. Promote exact artifacts. | 4,000 nodes and 7,000 links retained, no relaxed limits. Check phones and full-day soak separately. Validate Canada backup, isolated restore and live service. Verify Worldwide anonymous install and upgrade on AMD64 and ARM64. |

### Review inventory

- **Map** covers the first frame, live badge, search, view picker, dock, hints, attribution, legends, toast priority, camera, Follow card and exclusions, layer presets, appearance and sound panels, inspector and recovery states. Check terrain, roads, buildings, outlines, scopes, density, labels, stations, clusters, hover, focus and all arrival and departure effects.
- **Netgraph** adds region spacing, dragging, filters, reset, component focus, neighbour selection, 3D framing, edge inspection, density, label collisions, scope semantics and route visibility during live pulses.
- **Terminal** adds glyph fallback, area and road contrast, font sizing, keyboard hints, highlights, packet trails, readability in CGA, EGA, ANSI and custom palettes and an accessible counterpart to each canvas action.
- **Shared** covers onboarding, help, empty and stale data, connection recovery, missing graphics support, internationalization, storage migration, shortcuts, phone navigation, WebView lifecycle and the removal of duplicate controls. Capture a before and after scene for each surface and record remaining gaps.

### Data decisions · 13 December 2026

Use the coloured overlapping areas, small node labels, local counts, compact search and progressive inspector detail in the [Waev reference](https://waev.app/) as design cues. Draw original overlays from local observations. Keep actual boundaries, scope membership, repeat reports and grid grouping distinct. No area is a radio coverage prediction. Do not create links, stations or antenna positions from a catalogue.

[Beacon](https://github.com/MeshCore-Beacon/beacon-docs) publishes operator-defined groupings. The Canadian [IATA list](https://live.meshcore.ca/api/v1/iatas), [regions](https://live.meshcore.ca/api/v1/regions) and [scope names](https://live.meshcore.ca/api/v1/scopes) returned 47, 3 and 180 entries during review. Only 37 of the IATA codes matched the 62-code [MeshCore Canada catalogue](https://meshcore.ca/assets/regions/iata-regions.json). Do not merge by similar spelling, infer from proximity or turn a zone count into individual membership.

The [Canadian IATA map](https://meshcore.ca/assets/regions/NOTICE.txt) separates 35 published features from 62 starter or extension features. Keep the pair of code and source as the identity and distinguish planning boundaries from approved zones. The existing 193-partition geography has different semantics. Migrate the boundary and assignment tools separately with explicit tests for overlaps, gaps and old saved filters. Keep Worldwide free of Canadian defaults and credentials. Use local scope names and Maidenhead groups where an operator has no verified boundary source.

[MeshMapper](https://wiki.meshmapper.net/scopes-api/) provides names and aggregate counts. Any credential stays server-side. Require access from the intended host, respect cooldowns and ETags, and retain independent MQTT operation. Never add external totals to local observations. Preserve traffic API v2 and privacy rules.

### 0.16.0 · First increment

[Release notes](releases/0.16.0.md). Start with Scopes on the regular Map. The numbered redesign phases above take priority over the older roadmap below.

## 0.15.3 · Netgraph, mobile startup and Follow

[Patch details](releases/0.15.3.md). Phases 1, 3 and 4 cover incremental updates to dense graphs, earlier node delivery on mobile WebKit and local exclusions in every Follow scope. Check expiry, filtering, a held camera, duplicate labels, queue eviction and persistence across views. Measure first mesh paint with tiles held back. Retain the existing timeouts and link budgets.

Next, compare these synthetic runs with a full-day soak and a physical phone, including tab suspension and recovery.

## 0.15.2 · Route time on startup

[Follow-up](releases/0.15.2.md). Delay the snapshot until the map layers are ready and put the device two days ahead. Verify Map and Terminal count the same fresh link they draw as soon as the response arrives.

## 0.15.1 · Terrain performance and Canadian French

[Patch details](releases/0.15.1.md). Phases 1 and 4 continue with early terrain culling, marker refreshes only on visible changes and a saved language selector. Verify a 7,000-link scene with one nearby route, dense relief, marker freshness and two open views switching languages on the same feed. Check a 320 px viewport and preserve public node names.

Next, extend localization to specialist tools and help, run an overnight soak and compare phone interaction on a physical device. Keep those checks separate from the short synthetic browser runs.

## Next releases · Terrain, motion and everyday use

Ship in small paired releases. Each row has a separate acceptance check. Versioned release notes and the exact-image deployment record establish what has shipped.

| Phase | Scope | Acceptance |
| --- | --- | --- |
| 1 · Keep the map responsive | Align Worldwide startup with Canada. Coalesce terrain updates during camera movement and turn down only decorative passes. Compare consistent traffic loads and extend density coverage. | Retain the original 4k/7k budgets. Draw all 12,000 connections in a second 5,000-node scene. Record queue delay, heap, GPU objects and input recovery. Exercise hidden, resume and terrain. Extend with an overnight soak and real phone measurements before claiming all-day results. |
| 2 · Inspect a confirmed link | On-demand elevation cross-section, distance and live progress in the Map and Netgraph inspectors. Share the geographic path and handle the date line. | Check flat, mountain, failed tile and seam scenes. Leave missing samples blank. No new traffic fields, inferred links, antenna heights or coverage predictions. No elevation fetch on idle pages. |
| 3 · Motion and Follow | Refine source, relay and arrival pulses, fade recent trails, adjust atmosphere and decoration by density. Smooth Follow for multi-hop traffic. | Compare the same synthetic sequence at every graphics setting. Preserve timing, reduced motion, hold, manual interruption and quiet periods. |
| 4 · Personal tools | Local favourites, filtered Find, named views, wall mode, battery saving and language preferences. Start with Canadian French and an extensible translation catalog. | Keyboard, large text, narrow layouts, blocked storage, reset, background recovery, visible attribution and honest connection status. No accounts or stored packet history. |
| 5 · Worldwide setup | Private MQTT checks, guided setup, instance name, regional defaults and actionable troubleshooting. Canada retains its managed configuration. | Exercise unreachable broker, denied subscription, empty topic, region mismatch and first positioned advert. Verify privacy, existing Compose upgrades and clean anonymous installs on both architectures. |

Promote only the tested Actions images. For Canada, verify the live target, encrypted off-host backup and isolated restore before cutover. Verify public views, traffic, checkpoint progress and resource health for at least five minutes. Roll back on failure. Worldwide publishes self-hosted images and installer files.

## 0.14.2 · First mesh paint

Start one fresh network request alongside the renderer, draw the mesh independently of provider tiles, and schedule large route sets by work time. Check real rendered nodes, GPU draw calls, search and stream ownership with synthetic browser fixtures. [Release notes](releases/0.14.2.md)

## Search and recovery follow-up (0.14.1)

[Patch notes](releases/0.14.1.md) cover reconnect timestamps, in-progress searches, initial selection, keyboard menu dismissal and more precise load diagnostics.

## Performance and interface refresh (0.14.0)

[Release scope and changes](releases/0.14.0.md). Check snapshot recovery, keyboard and mobile navigation, 7,000-route rendering, scene suspension and reconnect ordering during qualification. Compare retained data and interaction latency separately from frame rate.

## Performance and animation (0.13.2)

[Audit and phased plan](performance-animation-audit-2026-11-06.md): the first package reduces shared GPU allocation, duplicate physics uploads and idle redraws, improves Chronoscope frame scheduling, and makes Netgraph graphics preferences effective. Source and regression checks are implemented; exact Actions qualification and delivery are recorded in versioned release evidence. Follow-up phases cover adaptive quality, mobile recovery and sustained-work profiling.

## Repeater scopes (0.13.0)

[Implementation plan](repeater-scopes-plan.md): observed repeat reports, explicit source provenance, persisted scope controls and bounded map rendering. [Released 1 November 2026](https://github.com/n30nex/CartoLite-Server/releases/tag/v0.13.0): exact-main validation, anonymous AMD64/ARM64 installation, checkpoint upgrade, image provenance and 42 release assets verified.

## Browser reliability (0.12.7)

[Bug-fix pass](bugfix-pass-2026-10-29.md): server-aligned data age, stable Follow timing, live-event validation and atomic route updates. Canada also decouples Netgraph from optional region downloads and preserves recent Labs metrics. Qualification and deployment are recorded in release evidence.

## System bug fixes (0.12.6)

[End-to-end bug-fix audit](system-bugfix-audit-2026-10-27.md): retained/stale observation semantics, metadata freshness, bounded ingest memory, exact role validation, MQTT lifecycle and Canada region-worker recovery. Qualification and deployment are tracked in the release evidence.

## Experimental graphics and interaction (0.12.5)

[Chronoscope, Firehose and Pachinko audit](experimental-visual-audit-2026-10-27.md): stronger scene framing, colored packet shading, clearer arrivals, camera presets, direct freeze controls, touch inspection and quieter idle rendering. Exact Actions and public deployment qualification accompany the release.

## Dependency maintenance and repository refresh (0.12.4)

[Open-PR review and maintenance patch](maintenance-2026-10-26.md): resolve identified dependency alerts, update supported toolchains and browser tests, restore Worldwide update tracking, and refresh both README front pages. Exact Actions qualification and release/deployment evidence accompany the published release.

## Theme cohesion (0.12.2)

[All-page palette and interface audit](theme-cohesion-audit-2026-10-25.md): shared semantic colours, coordinated palettes, readable mixed scene/interface themes, consistent controls and preserved Terminal customization. Actions qualification and release evidence accompany the versioned release.

## Visual polish (0.12.1)

[All-page audit and patch](visual-polish-audit-2026-10-25.md): responsive 3D framing, readable Terminal recovery, compact navigation and reachable packet inspection. Validation and release status are recorded in the versioned release notes.

## Packet arcade and 3D sculpture (0.12.0)

[Implementation and release plan](packet-arcade-plan.md): grouped icon navigation, generated machine materials, Pachinko, a fully controllable Chronoscope sculpture, and release responsiveness/startup qualification. Exact tested artifacts and deployment results are recorded in the published release notes.

## Firehose spectacle and operator page choices (0.11.1)

Implementation and release qualification: [luminous packet and solver update](firehose-spectacle.md). Includes operator-selected optional pages through `EXTRA_PAGES`, default/subset/all routing and navigation checks, and checkpoint-preserving Compose upgrades. [Install and page choices](deployment.md#choose-the-pages-on-your-server).


## Firehose delivery (0.11.0)

Implementation and release qualification: [physical packet box plan](firehose-plan.md).

## Chronoscope delivery (0.10.0)

Delivered in the tagged Chronoscope release, including the long-session reliability fixes. See [the scoped plan](chronoscope-plan.md); unrelated audit items retain their recorded status.

Updated 22 October 2026. Current audit: [end-to-end UI/UX review](ui-ux-audit-2026-10-17.md).
The [older roadmap](roadmap-archive-2026-09.md) is preserved as a dated record;
its Planned labels and build-size caps are not current instructions.

## Previously verified release baseline

Canada **0.17.4**, Worldwide **0.8.5**, Canada Android **1.1.2**. Already shipped:
shared appearance and six route presets; cinematic effects and quality/motion
controls; optional Map and Netgraph 3D; buildings/topography; scoped ten-second
Follow; region layout/dragging/filtering and live-only routes; compact phone
navigation; Terminal with improved geographic detail and bright packet glyphs;
Canada Labs and native Android navigation/recovery. Worldwide has key-free maps,
AMD64/ARM64 images and version-matched installer files. Hard build-size caps are
removed; runtime/performance/privacy/security gates remain.

The separate unfinished reliability work is not part of this shipped baseline.
It must be reviewed against current main before integration, preserving the new UI.

## Phases

| Phase | Status | Deliverable | Exit condition |
| --- | --- | --- | --- |
| 1. Everyday navigation and recovery | Delivered | UI01–UI06/UI15: live search refresh, dialog Back/Escape, quiet dismissible map notices, actionable empty Netgraph, reachable Follow actions, stable Labs feedback and this reconciled roadmap. Released in Canada 0.17.3 / Worldwide 0.8.4. | Baseline reproduction; focused tests pass without weakening assertions; full Actions gates; reviewed paired PRs; exact images, qualified Canada deployment and Worldwide installs. |
| 2. Controls, discovery and explanations | Delivered; [delivery status](https://github.com/n30nex/CartoLite-Server/releases/tag/v0.8.5) | UI07/UI08: relevant per-view controls (including a true High-quality override in Labs), consistent visible help, clearer active filters and route/live/observer-only explanations. Silent voice browsing and reliable immediate mute. | Keyboard/Back/focus, 320px/short landscape, enlarged text, sound opt-in and no duplicate feed/layout reset. |
| 3. Animation and visual clarity | Active: Terminal customization | UI09/UI10: semantic Terminal network ink, dense-label priority, purposeful live emphasis, consistent ground/perspective behavior and measured sustained quality. Review each Labs scene independently. | Fixed-time synthetic GPU/Canvas/audio comparisons; all themes/presets; terrain/buildings/date-line/context loss; unchanged 4k-node/7k-route and responsiveness gates. |
| 4. Recovery and release hardening | Planned integration | UI11/UI12: reconcile the separate retained/freshness/clock/region-loading work; clear development-tool advisories through existing dependency PRs; extend browser/accessibility coverage. | Conservative topology/privacy; real reconnect/failure scenarios; exact native images and checkpoint-preserving anonymous installs. No unrelated branch resets or local builds. |
| 5. Optional additions | Planned | UI13/UI14: named local views, public-only share links, bounded role/recent/in-view Find filters, EN/FR Canada chrome and worldwide locale/units. Approved extra tile providers remain a separate configuration decision. | Demonstrate a useful task, reversible saved settings and explicit data/coverage limitations before broadening the UI. |

## Scope and validation

- Both editions: Map, Netgraph, Terminal; layers, themes/presets, Find, inspectors,
  Follow, sound, status/error/empty states, keyboard/touch, suspension and recovery.
- Canada only: region registry, Packet Pond, Firefly Meadow, Mesh Loom, Little
  Mesh Villages and Android. Do not import these product features into Worldwide.
- First package changes hosted UI only; the existing signed Android app receives
  it without a new APK. Keep original identity/certificate for any future native
  release. Physical-device testing remains optional by owner instruction, and
  must never be claimed from emulator evidence.
- All builds/tests/browser artifacts run in Actions with synthetic fixtures.
  Keep the scratch, non-root, read-only container and public API v2 unchanged.
- Runtime performance and privacy are release gates. Artifact sizes are reports.
  Historical links remain still; actual live packets retain timing and meaning.

## Status rules and delivery

Planned means not implemented. Active means work underway. Implemented means
source and tests exist; it is not deployment proof. Delivered requires reviewed
merged code, exact passing main artifacts, release checks and the applicable
runtime/installation evidence. Record the paired PRs and release manifests for
each phase; private operational records hold target/backup/restore observations.

Phase 1 review: [Canada PR 102](https://github.com/n30nex/CartoLite/pull/102) and
[Worldwide PR 33](https://github.com/n30nex/CartoLite-Server/pull/33). The initial
commit is a deliberate failing baseline before fixes, not a release candidate.

Phase 1 was delivered on 17 October 2026:
[Canada 0.17.3](https://github.com/n30nex/CartoLite/releases/tag/v0.17.3) and
[Worldwide 0.8.4](https://github.com/n30nex/CartoLite-Server/releases/tag/v0.8.4).
Canada's [exact-main CI](https://github.com/n30nex/CartoLite/actions/runs/39064393830)
passed 224 frontend and 321 browser cases; its
[161 deployed browser checks](https://github.com/n30nex/CartoLite/actions/runs/39066754097)
passed without retries. Three live observations over 369.4 seconds confirmed
advancing traffic/checkpoints and zero drops/restarts after an encrypted backup
and isolated restore. That exact tested image was deployed and qualified.

Worldwide's [exact-main CI](https://github.com/n30nex/CartoLite-Server/actions/runs/39064086634)
passed 198 frontend and 273 browser cases, including native anonymous AMD64/ARM64
installs and checkpoint-preserving upgrades. One existing basemap startup wait
retried; all 64 new UI cases passed without retries. Published checksums,
provenance and screenshot hashes were verified for both editions.
[Product pages](https://github.com/n30nex/Canadaverse-Site/pull/91) were updated
and [checked live](https://github.com/n30nex/Canadaverse-Site/actions/runs/39067598801).
The existing Android 1.1.2 APK is unchanged; physical-device acceptance is not
claimed. Phase 2 implementation follows below; phases 3-5 remain planned.

## Phase 2 implementation

Canada 0.17.4 / Worldwide 0.8.5 add relevant per-view Display controls, reachable
Help, visible Netgraph filter scope with a scoped clear action, silent previous/next
voice browsing and immediate keyboard mute. Canada Labs restores explicit High
quality after automatic economy. Pending browser audio resumes cannot undo mute.
The new Find filters remain an optional addition; existing Find recovery is retained.

The linked release record carries final validation and delivery status. This
versioned roadmap records the source implementation; publication alone is not
proof of a healthy deployment. The release notes distinguish these stages.

## Next package: Terminal customization

Target Canada 0.18.0 / Worldwide 0.9.0. Add a compact Terminal options editor
inside Display with BBS, Amber, Green, CGA, EGA and Cel-shaded presets. Provide
separate semantic colours for geography, traffic, nodes, labels and interface,
colour-picker/hex/HSL sliders, independent map brightness, live glow and typography.
Keep a readable reset/editor surface even for low-contrast custom palettes.

Convert geography before drawing the existing network layers. Preserve solid
route cores, source topology, hit geometry and packet/audio timing. Offer Braille,
ASCII, pixel blocks or flat cel-shaded geography, and character or smooth packets.
Keep bounded sampling, quality/reduced-motion behavior, fallback and context recovery.
Fonts are bundled locally with their licences and only loaded by Terminal.

Migrate legacy phosphor/glyph/grid preferences; save the new profile separately
and synchronize Terminal tabs. Existing Map/Netgraph styles, layers and sound remain.
Actions must cover all presets, arbitrary colour separation, mobile bounds, font
loading, keyboard input, migration/reset, cross-tab behavior, unchanged live timing,
context recovery and the existing scale/privacy/installation gates. Exact-image
release and Canada qualification follow passing paired reviews. The remaining
phase 3 Labs/dense-label/terrain audit and phases 4-5 remain planned.

Owner-selected Terminal defaults (18 October): routes/live/heatmap/labels/roads/
buildings on; clusters/regions/Topo/3D off; 15-minute routes, 15% Topo shading;
BBS/ANSI fine Braille, Spectacle, Complete, High, system motion, standard text
and Neon routes. Terminal layer/display settings now use separate storage from
Map/Netgraph, while existing Terminal custom profiles and sound choices persist.

## Supplemental visual audit

The owner-supplied 15-page visual audit adds A01–A15, separate from this audit's
UI identifiers. [The follow-up](visual-audit-followup-2026-10-18.md) prioritizes a
measured selected-node/inspector layout and complete duration labels after the
Terminal package, then scope handoff, overview/selection clarity and control copy.
These findings remain planned until reproduced and verified on current code.

## Long-session browser reliability

Active: [22 October browser-session audit](browser-session-audit-2026-10-22.md).
Target Canada **0.18.1** and Worldwide **0.9.1**. Address retained GeoJSON
updates and terrain textures through the upstream renderer fixes; suspend hidden
feeds and refresh once on return. Synthetic resource/recovery checks and the
existing full Actions gates must pass before exact-image release and deployment.
Canada 0.18.0 / Worldwide 0.9.0 are the preceding Terminal customization releases.
