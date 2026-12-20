[What changed in 0.23.0](docs/releases/0.23.0.md) · [Connect MeshMapper directly](#direct-meshmapper-setup) with a regional key.

# CartoLite Server

**A live, visual home for your MeshCore network.**

[Install with Docker](#quick-start) · [Live examples](#live-examples) · [Windows viewer 1.1.0](#windows-desktop) · [Latest server release](https://github.com/n30nex/CartoLite-Server/releases/latest) · [Deployment guide](docs/deployment.md)

Turn a MeshCore MQTT feed into a geographic map, an interactive topology diagram and an optional ASCII map. One small service, no database, and no map key required. Published images run on **Intel/AMD and ARM64**, including 64-bit Raspberry Pi hosts.

[Repeater details](docs/repeater-inspector.md) lets you search neighbours, compare distances and inspect links. Connect MeshMapper, Beacon or both for optional radio and site records.

<p align="center"><a href="docs/visual-assets.md"><img src="web/public/cartolite-cover.jpg" width="680" alt="CartoLite Server with a radio tower above a chain of islands at night"></a></p>

<details>
<summary>See the map with sample traffic</summary>

![CartoLite map with scope controls](https://github.com/n30nex/CartoLite-Server/releases/download/v0.21.0/scope-focus-1280.png)

*Screenshots use synthetic traffic. [More screenshots and verification](https://github.com/n30nex/CartoLite-Server/releases/latest).*

</details>

## Live examples

- [Canada](https://carto.canadaverse.org/) — the Canada edition, with its Android app.
- [EastMesh](https://carto.eastmesh.au/)
- [Flatus Lifir](https://move.flatuslifir.is/)

Community installations may run different releases and enable different pages.

## Windows desktop

[Installer (2.66 MB)](https://github.com/n30nex/CartoLite/releases/download/windows-v1.1.0/CartoLite-Windows-1.1.0-x64-Setup.exe) · [Portable EXE (661 KB)](https://github.com/n30nex/CartoLite/releases/download/windows-v1.1.0/CartoLite-Windows-1.1.0-x64-Portable.exe) · [1.1.0 release notes and checksums](https://github.com/n30nex/CartoLite/releases/tag/windows-v1.1.0)

The viewer includes all three live examples. To connect to your own CartoLite Server, press **Ctrl+L**, choose **Add server** and enter its web address. The viewer runs on Windows 10 or 11 x64 with Microsoft WebView2. You can use it without installing Docker or entering MQTT credentials.

For portable use, save the single EXE in a writable folder. When upgrading, keep your existing `Data` folder beside it to retain saved servers and settings. Both downloads are unsigned. [Setup, verification and keyboard shortcuts](https://github.com/n30nex/CartoLite/blob/windows-v1.1.0/windows/README.md).

## Quick start

You need **Docker Engine, Docker Compose v2 and access to a MeshCore MQTT broker**. CartoLite subscribes to that broker; it does not include an MQTT server or listen on port 1883. Your observers publish to the broker, and CartoLite reads the feed from it.

In a new installation directory, download:

```sh
curl -fLO https://github.com/n30nex/CartoLite-Server/releases/latest/download/compose.yml
curl -fL https://github.com/n30nex/CartoLite-Server/releases/latest/download/default.env.example -o .env
```

Edit `.env`: set `MQTT_BROKER_URL`, `MQTT_TOPIC` and any required username/password. Keep the file private. Then:

```sh
docker compose pull
docker compose up -d --no-build
curl --fail http://127.0.0.1:8080/readyz
```

If the feed stays offline, run `docker compose exec -T cartolite /cartolite doctor`. It checks a separate 20-second subscription and prints only counts and guidance. [Diagnose MQTT or customize this installation](docs/deployment.md).

Open [Map](http://localhost:8080/) or [Netgraph](http://localhost:8080/netgraph/). Use `curl.exe` in Windows PowerShell. **Upgrading?** Keep your existing `.env` and data volume; follow [upgrades and rollback](docs/deployment.md#upgrades) instead of overwriting them.

The default bind is loopback-only. For a public site, use a TLS reverse proxy. For trusted LAN access, explicitly set `CARTOLITE_BIND_ADDR=0.0.0.0`. See [deployment](docs/deployment.md) for both. A broker running on the host is not `localhost` from inside the container: use an address reachable from CartoLite's Docker network.

```sh
# Container status and recent operational logs
docker compose ps
docker compose logs --tail=100 -f cartolite
```

`/healthz` checks the process; `/readyz` also checks feed readiness. A connected, quiet mesh can be ready without new packets. No separate log-file path or inbound MQTT port is needed.

## Direct MeshMapper setup

CartoLite can show a repeater’s radio, antenna, power, site height, reported scopes and measured mobile distances **without Beacon**. MQTT still supplies the map and links.

1. Ask your [MeshMapper regional or group admin](https://wiki.meshmapper.net/api-keys/) for an **integration key** with Repeaters access and the matching region or group subdomain. Publishing observer data alone does not grant read access.
2. Use the [0.23.0 Compose file](https://github.com/n30nex/CartoLite-Server/releases/download/v0.23.0/compose.yml). On upgrade, keep your existing `.env`, volume and custom settings. Update any existing image pin to `CARTOLITE_IMAGE=ghcr.io/n30nex/cartolite-server:0.23.0`. If you maintain your own Compose file, pass both new variables through to the service.
3. Edit the private `.env` beside `compose.yml`. For a site at `abc.meshmapper.net`, use `abc`. Replace both example values. A blank `BEACON_ORIGIN` disables Beacon.

```dotenv
MESHMAPPER_REGION=abc
MESHMAPPER_API_KEY=replace_with_your_integration_key
BEACON_ORIGIN=
```

4. Apply the settings from the Compose directory.

```sh
chmod 600 .env
docker compose pull
docker compose up -d --force-recreate cartolite
docker compose ps
```

5. Open a matching repeater and choose **Repeater details** → **Radio & site**. Look for **MeshMapper · Direct**. If the lookup fails, check `docker compose logs --tail=50 cartolite` and confirm the region and permissions with the key issuer. Never post your key or resolved Compose configuration.

Leave both MeshMapper fields empty to disable direct reads. Beacon remains optional. Set `BEACON_ORIGIN` to a compatible public HTTPS origin to use both. See [lookup limits and troubleshooting](docs/repeater-inspector.md#operator-settings).

## Choose your pages

**Map and Netgraph are always enabled.** Terminal is optional.

| View | What you can do |
|---|---|
| **Map** | Watch confirmed hops on a geographic map. Explore terrain, buildings, heatmaps and optional 3D. |
| **Netgraph** | Follow the topology with recognizable geographic groups, optional 3D, region filters and draggable region layouts. |
| **Terminal** | Explore the same traffic in Braille, ASCII, pixel or cel-shaded styles with your own colours and fonts. |

Open the current view button to switch destinations. Select a station first to carry it across views. Netgraph shows stations with confirmed connections. Use **3D** for terrain or to orbit the graph.

To add Terminal, set "EXTRA_PAGES=terminal" in .env and recreate the service with the matching Compose file. Leave the value empty for Map and Netgraph only. Existing lists with retired page names still start. See the [upgrade guide](docs/deployment.md#choose-the-pages-on-your-server).

<p>
  <img src="https://github.com/n30nex/CartoLite-Server/releases/download/v0.21.0/find-map.png" width="49%" alt="Searching for a station on the map">
  <img src="https://github.com/n30nex/CartoLite-Server/releases/download/v0.21.0/netgraph-inspected-traffic.png" width="49%" alt="Inspecting a station in Netgraph">
</p>

## Read live activity

The counter at the top left tracks packets received during this visit. The arcs light up on new traffic. On Map and Netgraph, a glint follows the packet, a ripple marks each relay and a ring marks arrival. Retained links stay still. Choose **Calm** or **Minimal** under **Display** for fewer effects.

<p>
  <img src="https://github.com/n30nex/CartoLite-Server/releases/download/v0.21.0/live-signal.png" width="49%" alt="Live packet counter and signal arcs">
  <img src="https://github.com/n30nex/CartoLite-Server/releases/download/v0.21.0/signal-views.png" width="49%" alt="View picker in version 0.21.0">
</p>

## Preview your settings

Compare the map styles and layers, then fine-tune lines, glow and trails in the route sample. The previews are silent. In Netgraph the top-down view follows your region spacing and placement. In Terminal the sample combines your colours, fonts and characters.

<p>
  <img src="https://github.com/n30nex/CartoLite-Server/releases/download/v0.21.0/layer-picker.png" width="49%" alt="Map layer illustrations and style swatches">
  <img src="https://github.com/n30nex/CartoLite-Server/releases/download/v0.21.0/route-picker.png" width="49%" alt="Route presets and line preview">
</p>
<p>
  <img src="https://github.com/n30nex/CartoLite-Server/releases/download/v0.21.0/graph-picker.png" width="49%" alt="Top-down preview of Netgraph regions and links">
  <img src="https://github.com/n30nex/CartoLite-Server/releases/download/v0.21.0/terminal-swatches.png" width="49%" alt="Terminal palette swatches and sample scene">
</p>

## Built for everyday use

Open **Find** at the upper right or press **/** to search for a node. The dock keeps **Follow**, **3D** and **Sound** within reach. Open a tip in Layers or Display for more detail. Press **Escape** to close the tip and keep editing.

**Follow → Ignore** skips the selected nodes in every Follow area. Pick a node from the current activity, search by label or use **Ignore in Follow** on its card. **Allow** and **Clear list** undo the choice. This browser remembers the list for this site. Packets still animate and sound as usual.

- **Find, inspect and follow:** search public node names, inspect confirmed neighbours and routes, or use ten-second Live Follow with a countdown, area/node scopes and Hold/Next controls.
- **Make it yours:** Aurora, Glacier, Ember and Violet interface palettes; light/dark panels; Night, Daylight and Streets scenes; six route presets and advanced line controls. Terminal has its own colour/font studio.
- **Hear the mesh:** [31 opt-in sound voices](docs/sound-voices.md), including Dial-up Modem, with preview and volume controls. Only eligible visible live hops make sound.
- **Phone-friendly:** one compact view picker, coordinated sheets, touch controls, reduced-motion support and recovery after sleep or a lost connection.
- **A small service:** one Go process, bounded memory and one atomic topology checkpoint. No database, accounts, chat, visitor analytics or persistent packet history.

## Your feed and map provider

The default subscription is `meshcore/#`, using standard `meshcore/<region>/<publisher>/packets` and `.../status` topics. Use `MQTT_TOPIC` to narrow the feed or an exact comma-separated `REGION_ALLOWLIST` when sharing a broker. An empty allowlist accepts valid regions worldwide. Credentials remain server-only.

**OpenFreeMap** supplies the default vector map and buildings, with **Mapzen** terrain. No account or key is needed. Optional CARTO configuration uses an operator-supplied browser key at startup; it is not compiled into the image. See [provider configuration](docs/deployment.md#optional-carto-provider).

The container runs as a non-root user with a read-only filesystem, dropped capabilities, a persistent checkpoint volume and bounded logs/resources. Do not remove those settings when adapting Compose. See [architecture](docs/architecture.md) for retention and sizing context.

## Repeater scopes

Map → Layers → Map details → **Repeater scopes** shows native repeat reports in
1h, 6h or 24h windows. Select a visible-area legend row to highlight or isolate
members, and inspect a node for proportions, timestamps and separately labelled
reported configuration. Settings stay on this device; **Copy scope link** shares
exact, case-sensitive focus and window settings.

Color requires one largest observed repeat count. Ties, missing evidence,
unresolved scoped traffic and palette overflow stay neutral. Reports can include
several observers of one transmission; they are not RF airtime or unique packet
counts. Windows include the current partial UTC hour, with coverage gaps stated.
Filtering markers does not claim that a connection carried a particular scope.

The Worldwide scope overlay uses this installation’s MQTT. It needs no scope provider,
MeshMapper key, Canadian catalogue or Beacon service. Imported Canada scope
checkpoint extensions are ignored while existing topology remains compatible.

## Privacy and scope

Public data contains sanitized node labels, locations and confirmed topology. It does **not** expose keys, observer identities, raw paths, packet hashes, payloads, message text, credentials or resolver details. Route interpretation stays fail-closed; terrain and diagram heights are visual context, not radio coverage or antenna measurements. See [privacy](docs/privacy.md), [public API v2](docs/public-api.md) and [security reporting](SECURITY.md).

## Development and releases

Maintainer builds, tests, lockfile refreshes, screenshots and releases run in **GitHub Actions**. The toolchains are Node **24.22.1 LTS**, Go **1.27.5** and Playwright **1.61.1** with its matching pinned browser image. CI covers all npm dependencies, Go tests/vet/race, synthetic MQTT and privacy checks, browser/mobile rendering, long-session and performance checks, and container scanning.

The CI workflow's **Refresh dependency lockfiles** option exports a patch tied to its source commit for review. It does not run the qualification suite or publish an image. Apply the reviewed patch on the same branch, then run normal PR CI. See the [maintenance review](docs/maintenance-2026-10-26.md).

Green `main` publishes an attested `sha-<full-commit>` candidate. Versioned releases promote that tested digest without rebuilding and include installation files, a manifest, checksums and Actions screenshots.

Worldwide CI verifies native AMD64 and ARM64 images, anonymous pulls and checkpoint-preserving upgrades. [Source builds](docs/deployment.md#source-builds) remain available separately; the default Compose file consumes the published image.

## Documentation

[Deployment, upgrades and rollback](docs/deployment.md) · [Architecture](docs/architecture.md) · [Data sources](docs/data-sources.md) · [Netgraph](docs/netgraph.md) · [Terminal](docs/terminal-view-plan-2026-10-17.md) · [Sound](docs/sound-and-animation.md) · [Roadmap](docs/roadmap.md)

[MIT licensed](LICENSE). Derived from [CartoLite Canada](https://github.com/n30nex/CartoLite).
