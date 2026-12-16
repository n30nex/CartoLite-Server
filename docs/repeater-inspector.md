# Repeater details

Choose a repeater on Map, Terminal (when enabled) or Netgraph, then select **Repeater details**. On phones, switch between **Local links** and **Radio & site**. A snapshot time keeps the order and measurements stable while packets continue in the background. Close and reopen for a new snapshot. Press Escape or Back to return to the selected station.

## Reading the links

- Search by name, role or packet category. Sort by newest observation, total observations or farthest endpoint. Select a neighbour to open its station. Select **Terrain profile** on Map or Terminal, or **Connection details** in Netgraph, to inspect that link.
- Only CartoLite links heard within the selected window appear. Each total counts retained observations on those links, including observations before the window. One packet may produce several observations.
- Distances follow the short arc between published coordinates. Bearings run clockwise from north. The compass puts the farthest plotted neighbour on the outer circle. A bearing describes the stations’ positions and says nothing about packet direction. Co-located stations have no bearing.
- Local scope counts cover the current partial hour and the preceding 23 hours. A receiver hearing a packet does not establish that it forwarded it.
- **Beacon observations** list the latest regional row per matching peer, limited to known map stations from the most recent 128 peers. The signal-to-noise ratio may predate the latest observation. A minimum firmware version is a capability estimate. A stale flag belongs to Beacon.
- **MeshMapper** may provide radio and antenna details, heights, power, vehicle status, scopes and sampled mobile distances. An observed scope does not establish a configured default. Discovery pings and first-hop samples are separate distributions. These measurements cannot predict coverage. Missing measurements stay unknown. Records over 72 hours old are omitted.

## Operator settings

By default only this instance's local evidence appears. Set `BEACON_ORIGIN` to the public HTTPS origin of your own compatible Beacon deployment, for example `https://beacon.example.org`, and recreate the service. Leave out paths, credentials and queries. Leave blank to disable external lookups. The provider can include imported MeshMapper site records. This release contains no Canada-specific provider address or credential.

`GET /api/repeaters/{id}` accepts a displayed repeater's opaque CartoLite ID. The response separates local scopes, optional Beacon facts, matched peers and an optional site. No changes to traffic API v2. Names, prefixes and geographic proximity never join stations. Third-party records cannot add a node, route, location, scope vote, packet or sound.

The server fetches a private in-memory directory on demand using [Beacon's public contract](https://github.com/MeshCore-Beacon/beacon-docs/blob/dev/docs/api-contract.md#nodes). Only provider-issued cursors and UUIDs are sent to that origin. It can observe the server address, request timing and which of its own records were requested. No viewer headers, search terms or CartoLite identifiers are sent. No redirects or private network addresses are accepted. The index lasts 10 minutes and is limited to eight pages of 2,000 repeaters. Up to 64 detail records are cached for five minutes. Timeouts, incomplete indexes and throttling leave local inspection available. No raw provider documents, operator notes, contact lists, packet contents or identity keys are returned.

See the [MeshMapper repeater fields](https://wiki.meshmapper.net/repeaters-api/) and [access requirements](https://wiki.meshmapper.net/api-keys/).
