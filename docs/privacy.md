# Privacy boundary

The traffic API publishes schema v2 nodes, routes, status, and sanitized packet kinds. It never publishes full node or observer keys, raw paths, packet hashes, packet payloads, message text, server credentials, resolver reasons, or MQTT region labels.

The separate `/api/config` response contains only public map-provider settings and enabled page names. Optional CARTO browser keys are intentionally client-visible; MQTT credentials and other server configuration are never included. The default OpenFreeMap provider needs no key, and published images contain no operator or CI map key.

The Node Finder searches already-downloaded public labels in the browser. Queries are neither sent nor persisted. Inspector content is built with DOM text nodes rather than HTML insertion.

The browser stores only separate desktop/mobile views, map layer and route-window choices, and `{enabled, volume, scene}` sound preferences. Remembered sound still requires a fresh user gesture. There are no cookies, accounts, analytics, advertising identifiers, or visitor logs.

New Map views enable Topo by default. The browser requests Mapzen elevation tiles for the visible area from `elevation-tiles-prod.s3.amazonaws.com`. The provider receives the visitor’s network address and requested tile coordinates. CartoLite adds no traffic data, browser keys or visitor identifiers. Turn off both Topo and 3D to stop new elevation requests. Terminal starts with both off. OpenFreeMap supplies default geography and buildings. Optional CARTO geography uses an operator-supplied public browser key.

The atomic server checkpoint contains current topology and private resolver keys needed for restart. Treat it as private operational data: back it up encrypted, never publish it, and never attach a live copy to an issue.

## Optional regional records

When configured, CartoLite requests a regional MeshMapper repeater export on demand. MeshMapper receives the server address, time and integration credential over HTTPS. It receives no selected station identifier or browser headers. CartoLite matches records privately in memory and omits identity keys, exported coordinates, notes, administrator names and uploaded neighbour tables. See [directory privacy and caching](repeater-inspector.md#operator-settings).
