# Changelog

## 0.23.1 · Island view artwork

- Open the view picker to see an island bay on Map, an orbital mesh on Netgraph and a pixel-art radio tower on Terminal.
- The picker loads just the current view’s banner when opened. Short screens and forced-colour mode keep the space for controls.
- New cover art appears in the README and link preview metadata. The image stays on your server. Some preview services require an absolute URL.

[Upgrade and rollback](docs/releases/0.23.1.md)

## 0.23.0 · Direct MeshMapper access

- Show available site, radio and measured distance records directly from MeshMapper without requiring Beacon.
- Keep the regional key private and share one regional refresh across viewers for 30 minutes. Only an exact identity match can enrich a displayed repeater. Local MQTT paths, scopes and live packet timing stay independent.
- Label direct and imported records and distinguish missing matches from temporary failures in English and French.
- Update Go to 1.27.5, golang.org/x/net to 0.64.0 and Vite to 8.4.4 for security fixes.

[Setup and upgrade](docs/releases/0.23.0.md)

## 0.22.0 · Repeater details

- Open **Repeater details** from a station card in Map, Netgraph or Terminal. Search neighbours and sort by recency, observation count or distance.
- See endpoint distances and bearings, the farthest link, a desktop compass and direct access to terrain profiles or connection details.
- Review available radio, site, scope and signal records separately from local links. Directory observations never add routes.
- On phones, switch between **Local links** and **Radio & site** without losing your place. Back and Escape return to the station card.

## 0.21.1 · Packet paths and motion

- Ordinary direct traffic appears at the observer. TRACE links use only the sampled portion of the relay plan. Older links expire under the existing display window.
- Reverse traffic keeps its live direction without rearranging history. Disconnected or hidden segments no longer create false handoffs, trails or notes.
- Reconnecting clears stale effects and Follow subjects. Netgraph keeps new links visible during batching. Terminal lines up motion with the character grid.
- Map defers hidden route work. All three views add short scene and Follow transitions that respect reduced motion and battery saver.

## 0.21.0 · Three-view release review

- Find and Follow show location and observer details to distinguish stations with the same name. The Ignore list keeps keyboard focus when another tab changes it.
- Map waits for the visible station layer at startup, skips hidden cluster updates and keeps selected links in place when unrelated stations change. Street symbols can load while other layers are busy. If the detailed route shader fails, the same links use solid lines.
- Netgraph keeps inspectors stable during live traffic, bounds tooltips and avoids redundant hover and camera work.
- Terminal reuses its packet grid, clears old highlights and shows full cluster counts. Colour controls flag invalid values and announce slider units.
- Restoring a cached page resumes a single feed, even if visibility and page restoration events arrive together.
- Map and Netgraph remain the defaults. Set `EXTRA_PAGES=terminal` to offer Terminal. Upgrade with `ghcr.io/n30nex/cartolite-server:0.21.0` or its release digest.

## 0.20.0 · Art and motion

- The live counter tracks packets received during this visit. Particle arcs respond to new arrivals and settle when traffic stops. Replayed events stay out of the count.
- On Map and Netgraph, fine glints show which way a packet is travelling. A ripple marks each confirmed relay and a distinct ring marks arrival. Rings follow the local plane as you tilt the view in 3D.
- Station marks, cluster counts and legend symbols are easier to distinguish. In Netgraph, a split ring marks the selected station and leaves its observer ring visible.
- An orbital view of Earth appears in **Switch view** and **About**. Open **Display** to adjust the effects or reduce motion.
- Map and Netgraph remain the defaults. Set `EXTRA_PAGES=terminal` to offer Terminal. Upgrade with `ghcr.io/n30nex/cartolite-server:0.20.0` or its release digest.

The public traffic API, route interpretation and checkpoint format stay unchanged. See the [roadmap](docs/roadmap.md) and [deployment](docs/deployment.md).

## 0.19.0 · Visual layer picker

- Open **Layers** to compare map styles and see how terrain, buildings and labels look. Choose an interface colour and packet effects from the swatches.
- Pick one of six route styles. The silent sample updates as you adjust line width, glow and trails in **Advanced route styling**.
- In Netgraph, open **Display → Region layout** to preview the graph from above as you adjust spacing or move one region. Hide historical routes to watch live packets on their own.
- In Terminal, open **Layers → Appearance** to try six palettes and see how your glyphs, fonts, colours and glow work together. Reset the display to return to BBS.
- Select a station to see when it was last heard, its neighbours and the latest packet category on each confirmed link. Open terrain and scope details when available. **Ignore in Follow** skips a station without hiding its traffic.
- Map and Netgraph remain the defaults. Set `EXTRA_PAGES=terminal` to offer Terminal. Upgrade with `ghcr.io/n30nex/cartolite-server:0.19.0` or its release digest.

The public traffic API, route interpretation and checkpoint format stay unchanged. See the [roadmap](docs/roadmap.md) and [deployment](docs/deployment.md).

## 0.18.0 · Compact controls

- Find moves to the upper right on Map, Netgraph and Terminal. Press **/** to search, use the arrow keys to choose a node and press **Enter** to inspect it.
- Follow, 3D and Sound have dedicated icons in the smaller dock. See when Follow is on hold, sound is muted or a control is unavailable.
- Open tips inside Layers and Display for explanations. **Escape** closes a tip first and returns focus to its heading. Short confirmations replace routine notices, while errors and retry controls stay visible.
- Map and Netgraph remain the defaults. Keep `EXTRA_PAGES=terminal` to offer Terminal. Upgrade with the published `ghcr.io/n30nex/cartolite-server:0.18.0` image or its release digest.

The public traffic API, route interpretation and checkpoint format stay unchanged. See the [roadmap](docs/roadmap.md) and [deployment guide](docs/deployment.md).

## 0.17.0 · Three views

- Open the current view in the dock to switch between Map, Netgraph and Terminal. The picker works with touch, arrow keys, Home, End and Escape. A selected public station travels with the link when available.
- Ordinary 3D terrain, Topo, Buildings, Netgraph 3D, scopes, sound and Follow remain available. Switching views keeps supported preferences.
- Chronoscope, Firehose and Pachinko have been retired. Old bookmarks return to Map. The removed renderers, artwork and Three.js dependency are no longer bundled.
- Map and Netgraph remain enabled by default. Set EXTRA_PAGES=terminal to offer Terminal. Existing lists containing the former optional page names still start. Remove the retired entries when convenient.

The public traffic API, route interpretation and checkpoint format stay unchanged. See the [roadmap](docs/roadmap.md) and [deployment guide](docs/deployment.md).

## 0.7.3 - Compact phone controls

- Use one labelled phone dock with a view picker, Find, Layers/Display, Follow, 3D and Sound. Keep reset, view tools and graph zoom reachable in their menus.
- Keep Netgraph regions, focus, route visibility and the route window together in its mobile settings sheet; retain desktop controls and saved layouts.
- Add explicit Find/Sound close buttons, viewport-aware sheets for the keyboard, readable form fields and complete inspector coordinates.
- Start phone map credits collapsed but accessible, and group secondary map details behind a disclosure. Preserve saved preferences, packet/audio timing and all retained routes.

## 0.7.2 - Arrange and filter Netgraph regions

- Spread region bubbles with a 100–400% spacing slider; drag a region label or use movement buttons to rearrange its whole group in top-down or 3D.
- Search region codes/names and choose one or several with checkboxes. Filtering also limits search, inspection, live effects and Follow to those regions.
- Hide standing route lines with the Routes button while live packets keep moving and briefly light their connections before fading.
- Remember layout, filtering and route visibility on this device. Reset the arrangement without changing sound, display style, route window or region selection.
- Keep node membership, route meaning and packet/audio clocks unchanged during layout edits; cover persistence, gestures, filtering and dense-scene performance in Actions.

## 0.7.1 - Correct 3D Netgraph camera orientation

- Correct the reversed perspective depth so 3D looks down onto the scene: nearby groups appear larger and raised connections sit above the ground.
- Keep panning, pointer anchoring, route picking and packet effects aligned with the corrected camera; top-down mode is unchanged.
- Add physical camera-orientation regressions alongside the existing projection, gesture, mobile and scale checks.

## 0.7.0 - 3D Netgraph and connection inspection

- Start top-down, with a 3D button for raised geographic groups, arched links and depth-aware live packet effects.
- Add desktop orbit and touch pinch/twist controls, keyboard rotation, tilt controls in Display and Fit all.
- Frame a selected node and its current-window neighbours once; incoming traffic preserves the camera.
- Inspect connections directly or from neighbour lists, choose overlapping lines, and see endpoint distance, last category/time and honestly labelled retained totals.
- Share projected curves across drawing, packet progress, picking and audio visibility; preserve themes, route styles, 31 voices and the existing public API.
- Preserve established positions through reconnects and relocate reassigned nodes without rearranging their peers.
- Extend synthetic camera, gesture, inspection and 4,000-node/7,000-route performance checks in Actions.

## 0.6.4 - Dial-up packet sound

- Add **Dial-up** under Sound → Voice → Signals & percussion: a short modem carrier, answer sweep and scratchy handshake chatter.
- Expand the shared Map and Netgraph catalog to 31 voices, with explicit preview and saved selection.
- Preserve opt-in sound, volume, visible-hop timing, stereo positioning and one oscillator per hop. No samples, downloads or audio dependencies.
- Extend Actions audio checks and retain a synthetic Dial-up WAV for listening review.
- Update the Go build/runtime to 1.26.9 and x/net to 0.60.0 for the October HTTP/TLS security fixes, retaining the existing image scan gate.

## 0.6.3 - Reliability and ingest performance

- Replace full-table node identity scans on every update with an incremental index; retain known positions across coordinate-free region aliases and prevent stale alias events from moving nodes backwards.
- Keep reconnect catch-up in state and route counts without replaying it as fresh animation, sound, or Follow activity.
- Avoid rebuilding attached route geometry when only a node label or freshness changes.
- Drain accepted observations into the final checkpoint and cancel active event streams during shutdown.
- Generate unique clean-session MQTT identities for unconfigured installations; explicit broker IDs remain unchanged. Clear an old shared default when upgrading multiple installs on one broker.
- Record the end-to-end audit, synthetic regressions and index benchmark in docs/audit-2026-10-02.md.
- Verify anonymous published-image upgrades from the exact 0.6.2 image on AMD64 and ARM64, retaining the legacy 0.4.1 migration check.

## 0.6.2 - Compact map controls

- Fit the map legend into the bottom-left corner.
- Shrink desktop Map and Netgraph dock buttons while retaining full-size touch targets on phones and tablets.
- Put a 3D shortcut directly in the map dock, synchronized with Layers and saved preferences; entering 3D still enables Topo and Buildings.
- Compact theme-aware map credits and center their toggle, preserving all attribution links and keyboard access.

## 0.6.1 - Edge content integrity

- Prevent automatic proxy/CDN script injection into Map and Netgraph HTML with `Cache-Control: public, no-cache, no-transform`; keep the existing strict Content Security Policy and traffic API unchanged.

## 0.6.0 - Cinematic overhaul

- Add Spectacle, Calm and Minimal effects, automatic detail/graphics, shared motion and text-size controls while retaining saved styles and sound settings.
- Draw live packet cores, directional trails and terrain-aligned arrival effects with shared WebGL2 batches and Canvas fallback. Historical links stay still and packet/audio timing is unchanged.
- Introduce a compact dock, fixed node inspector, selection continuity between views, reversible layer combinations and native/browser Back handling for menus.
- Add scoped ten-second Follow with Hold, Next and Inspect; bring live directing and area/component focus to Netgraph.
- Reduce crowded labels and animated area badges, preserve every retained route, and improve light/dark contrast and keyboard focus.
- Add explicit voice preview and mute controls for the existing 30 sound voices.
- Preserve key-free OpenFreeMap, worldwide geographic grouping and tested AMD64/ARM64 Docker installation.

## 0.5.0 - 2026-09-12

- Add shared Map/Netgraph themes, six route presets, advanced styling controls and readable light/dark palettes.
- Add desktop buildings and camera controls, sharp configurable route strokes and adaptive date-line-safe terrain animation.
- Cull distant terrain work before projection, reuse endpoint samples, and bound terrain zoom for compatible building overlays and responsive close inspection.
- Default to key-free OpenFreeMap; provide optional CARTO browser configuration at runtime without embedding keys in images.
- Publish tested and attested amd64/arm64 Docker images, a pull-only Compose installation, source archives and checksum manifests.
- Validate native installations, checkpoint-preserving upgrades, anonymous image pulls, privacy, performance and browser behavior in Actions.

## 0.4.1 - 2026-09-12

- Keep desktop node details above live packet trails and map shading so traffic cannot obscure the card. Preserve the toolbar and phone sheet layer order.
- Add a synthetic browser regression that checks the inspector against the actual packet canvas, including when the canvas normally ignores pointer events.

## 0.4.0 - 2026-09-11

- Expand live packet sounds from 3 to 30 voices: keys, mallets, plucked strings, bells, synths, sonar-like pings and percussion.
- Add grouped voice selection, clear sound names and descriptions, and preserve saved choices across Map and Netgraph.
- Give voices distinct harmonic spectra, envelopes, pitch bends, filter sweeps and note lengths while keeping one oscillator per visible hop, synchronized starts, opt-in playback and existing volume/muting behavior.
- Add native offline audio rendering checks for all 30 voices, preference and picker regressions, and shared-view browser coverage. No audio samples, remote assets or runtime dependencies are added.

## 0.3.2 - 2026-09-09

- Add the paired audit roadmap and begin its security and data-correctness milestone.
- Attach maintainer-dispatched CI results to the exact commit so pull requests expose their real validation status.
- Upgrade to MapLibre 6.4.1, configure its bundled worker, and check shipped frontend dependencies in CI. The map now requires WebGL2; Netgraph retains Canvas2D.
- Omit ambiguous source legs even when a conflicting identity has no coordinates. Preserve independently confirmed downstream hops.
- Reject non-finite RF values and MQTT envelopes larger than 64 KiB before normalization.
- Reconcile connected browsers after capacity evictions using a coalesced reset and matching snapshot.
- Expire retained topology during quiet periods, avoid clean checkpoint rewrites, and retain failure/retry visibility.
- Add synthetic attribution-sanitizer, source-collision, RF, input-size, capacity, retention and checkpoint-retry regression coverage.

## 0.3.1 - 2026-09-06

- Clear expired Live Follow cards and map highlights when the feed goes quiet, while keeping Follow ready for fresh activity.
- Keep hover labels readable with the light interface theme.
- Add browser coverage for quiet-feed expiry after the ten-second dwell.

## 0.3.0 - 2026-09-06

- Keep secondary controls in one compact Map menu on desktop, tablet and phone. Add saved Night, Daylight and Streets map styles, light/dark interface choices, labels/roads/live-packet toggles and route/Topo strength sliders.
- Replace the blurry wide-zoom route texture with exact GPU lines at every flat-map zoom. Reduce distant residue and selection glow while retaining terrain-draped routes in 3D.
- Hold Live Follow activity for ten seconds with a public node/packet card and countdown. Prefer nearby queued traffic, preserve camera orientation, and pause with a Resume action when the user explores or hides the tab.
- Preserve live sources while changing styles and keep all preferences local to the browser. Add synthetic customization, pacing and responsive regression coverage. See [map customization](docs/map-customization.md).

## 0.2.0 - 2026-09-05

- Bring the shared map improvements from CartoLite 0.9.1 through 0.11.0 to the worldwide self-hosted distribution.
- Add a worldwide Netgraph at `/netgraph/`, with stable topology, native touch pan/pinch/zoom, adaptive visual quality, synchronized hop audio, keyboard Finder navigation, node inspection, and selected-node packet emphasis. Group areas by standard Maidenhead grid squares derived from public coordinates, without country lists or external geocoding.
- Strengthen multidirectional Topo shading. Enabling 3D also enables and remembers Topo; disabling 3D retains Topo. Project packet trails, residue and ground rings through terrain, and drape historical routes in 3D while retaining the fast flat-map renderer.
- Keep date-line routes on their short geographic path. Split Canvas and historical strokes at the map seam without adding radio hops or musical notes.
- Improve responsive toolbar layout and recovery from closed streams, stalled state requests, malformed resets and startup failures. Preserve operator configuration, worldwide coordinate acceptance, optional exact region filtering, public API v2, and hardened runtime defaults.
- Validate synthetic worldwide, terrain, privacy, scale and desktop/mobile scenarios in GitHub Actions. Releases remain source-only; each operator supplies their own basemap key through a BuildKit secret.

## 0.1.0 - 2026-09-02

- Create the standalone CartoLite Server distribution from CartoLite 0.9.1.
- Accept valid public node coordinates across the Web Mercator world and use a global home view.
- Accept every syntactically valid MQTT region by default; retain an optional exact `REGION_ALLOWLIST` for operators who need one.
- Remove the Canadian broker default, Canadian coordinate gate, MeshMapper regions, Canadian route-texture bounds, and Canadaverse deployment configuration.
- Remove CartoLite Labs and every related renderer, image asset, route, test, and document.
- Remove the Android project, app links, signing material, download links, and mobile release documentation.
- Add a source-build Docker Compose flow using each operator's own CARTO key as a BuildKit secret.
- Preserve public API schema v2, MQTT/SSE recovery, route and packet visuals, musical traffic, node inspection, privacy assertions, checkpoint safety, and hardened runtime defaults.
