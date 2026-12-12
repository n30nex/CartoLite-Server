import { mkdir, readFile, writeFile, unlink, rmdir } from 'node:fs/promises';

// Reuse the Map document and its exact asset graph. A second bundled Map entry
// would move MapLibre into shared chunks also downloaded by Netgraph.
let html = await readFile('dist/index.html', 'utf8');
const manifest = JSON.parse(await readFile('dist/.vite/manifest.json','utf8'));
// Vite combines module tags in one HTML entry. Inject the independent entry
// after bundling so a deferred renderer cannot serialize the state download.
const snapshot = manifest['src/initialState.ts'];
if (!snapshot?.isEntry || !/^assets\/[\w.-]+\.js$/.test(snapshot.file)) throw new Error('Missing state entry');
if (snapshot.imports?.length) throw new Error('Snapshot entry must have no dependencies');
const early = '<script type="module" fetchpriority="high" data-request-mesh data-request-basemap src="/' + snapshot.file + '"></script>';
function prime(document, entry = early) {
  return document.replace(/<meta charset="UTF-8"\s*\/?>/i, '$&\n    ' + entry);
}
html = prime(html);
const graphEntry = early.replace(' data-request-basemap', '');
const graph = prime(await readFile('dist/netgraph/index.html', 'utf8'), graphEntry);
if (!html.includes(early) || !graph.includes(graphEntry)) throw new Error('Missing state entry in document');
await writeFile('dist/index.html', html);
await writeFile('dist/netgraph/index.html', graph);

const entry = manifest['src/terminal.ts'];
if(!entry?.isEntry || !/^assets\/[\w.-]+\.js$/.test(entry.file))throw new Error('Terminal entry missing from build manifest');
const visited=new Set(), css=new Set();
function collect(chunk) {
  for(const id of chunk.imports??[]) { if(visited.has(id))continue;visited.add(id);if(!manifest[id])throw new Error('Missing Terminal import');collect(manifest[id]); }
  for(const path of chunk.css??[]) {if(!/^assets\/[\w.-]+\.css$/.test(path))throw new Error('Invalid Terminal CSS');if(!html.includes(`href="/${path}"`))css.add(path);}
}
collect(entry);
if(!css.size)throw new Error('Terminal stylesheet missing');
const script = `<script type="module" src="/${entry.file}"></script>`;
const style = [...css].map(path=>`<link rel="stylesheet" href="/${path}">`).join('\n');
const terminal = html.replace('<html lang="en">', '<html lang="en" data-terminal="true">')
  .replace(early, () => early + '\n' + script)
  .replace('</head>', `${style}\n</head>`)
  .replace(/<title>(.*?)<\/title>/, '<title>Terminal · $1</title>')
  .replace('aria-label="CartoLite live map"', 'aria-label="CartoLite Terminal live map"')
  .replace(/(rel="canonical" href="https:\/\/[^"/]+)\//, '$1/terminal/')
  .replace(/(property="og:url" content="https:\/\/[^"/]+)\//, '$1/terminal/');
await mkdir('dist/terminal', { recursive: true });
await writeFile('dist/terminal/index.html', terminal);
// This manifest is build input, not a new public endpoint.
await unlink('dist/.vite/manifest.json');
await rmdir('dist/.vite');
