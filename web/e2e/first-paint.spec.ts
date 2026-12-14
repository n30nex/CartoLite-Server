import { test, expect } from '@playwright/test';
import { visualFixture } from './visualFixtures';

function barrier() {
  let release!: () => void;
  const held = new Promise<void>(done => { release = done; });
  return { held, release };
}

test.describe('@first-paint', () => {
  test('nodes and GPU strokes arrive before the basemap, even with a delayed renderer', async ({ page }, info) => {
    // At world zoom unclustered nodes must still be visible. The regular
    // search journey below also exercises the neighborhood-level view.
    await visualFixture(page, 1.5);
    let configs = 0;
    page.on('request', r => { if (new URL(r.url()).pathname === '/api/config') configs++; });
    const scripts = barrier(), tiles = barrier();
    let providerWaiting = false, scriptWaiting = false, snapshots = 0;
    page.on('request', r => { if (new URL(r.url()).pathname === '/api/state') snapshots++; });
    await page.addInitScript(() => {
      const fetch = window.fetch;
      window.fetch = function (input, init) {
        if (input === '/api/state') performance.mark('fixture:fetch');
        return fetch.call(this, input, init);
      };
      window.addEventListener('cartolite-map-ready', e => {
        const map = (e as CustomEvent).detail.view.map;
        const check = () => {
          if (!map.getLayer('nodes') || !map.queryRenderedFeatures({ layers: ['nodes'] }).length) return;
          // Overview needs point geometry only. It must not allocate street
          // sprites or a GeoJSON copy of the historical line mesh.
          if (map.getSource('route-details') || map.hasImage('station-repeater')
            || map.getSource('live-follow-activity') || map.getLayer('live-packet-effects')) performance.mark('fixture:extra-detail');
          performance.mark('cartolite:nodes-rendered');
          map.off('render', check);
        };
        map.on('render', check);
      }, { once: true });
    });
    // Block just the ordinary page entry, leaving the snapshot module runnable.
    await page.route(/\/assets\/main-[^/]+\.js$/, async route => {
      scriptWaiting = true;
      await scripts.held;
      await route.fallback();
    });
    await page.route(/https:\/\/(?:[^/]*basemaps\.cartocdn\.com\/vector\/carto\.streets\/v1\/tiles\.json|tiles\.openfreemap\.org\/planet)/, async route => {
      providerWaiting = true;
      await tiles.held;
      await route.fallback();
    });
    try {
      await page.goto('/', { waitUntil: 'commit' });
      // Measure dispatch and network arrival separately while main is blocked.
      await expect.poll(() => page.evaluate(() => ({
        ready: document.readyState,
        downloads: performance.getEntriesByType('resource').map(entry => new URL(entry.name).pathname).filter(name => name.endsWith('.js')),
        calls: performance.getEntriesByName('fixture:fetch').length,
      }))).toMatchObject({ calls: 1 });
      await expect.poll(() => scriptWaiting).toBe(true);
      await expect.poll(() => snapshots).toBe(1);
      await expect.poll(() => configs).toBe(1);
      scripts.release();
      await expect.poll(() => snapshots).toBe(1);
      await expect.poll(() => providerWaiting).toBe(true);
      await expect.poll(() => page.evaluate(() => ['nodes-rendered','routes-drawn'].every(
        name => performance.getEntriesByName('cartolite:' + name).length > 0
      )), { timeout: 12_000 }).toBe(true);
      await expect(page.locator('#map')).toHaveAttribute('data-rendered-route-segments', '1');
      await expect(page.locator('html')).toHaveAttribute('data-fixture-streams-active', '1');
      const marks = await page.evaluate(() => Object.fromEntries(
        performance.getEntriesByType('mark').filter(m => m.name.startsWith('cartolite:')).map(m => [m.name, Math.round(m.startTime)])
      ));
      expect(await page.evaluate(() => performance.getEntriesByName('fixture:extra-detail').length)).toBe(0);
      if (info.project.name === 'mobile-webkit' || info.project.name === 'mobile') {
        expect(marks['cartolite:initial-mesh']).toBeGreaterThanOrEqual(marks['cartolite:state']!);
        expect(marks['cartolite:initial-mesh']).toBeLessThanOrEqual(marks['cartolite:nodes-rendered']!);
      }
      console.log('First mesh paint with provider held', info.project.name, marks);
      await info.attach('first-paint-ms', { body: JSON.stringify(marks), contentType: 'application/json' });
    } finally {
      scripts.release();
      tiles.release();
    }
    await page.waitForLoadState('load');
    await expect(page.locator('#map')).toHaveAttribute('data-render-state', 'idle');
    await expect(page.locator('.mesh-startup')).toHaveCount(0);
    expect(snapshots).toBe(1);
    expect(configs).toBe(1);
    await expect(page.locator('#status')).toHaveAttribute('title', '3 nodes · 1 route');
  });

  for (const path of ['/', '/terminal/']) test('a late snapshot resets the route age clock on ' + path, async ({ page }) => {
    const state = await visualFixture(page);
    const now = Math.floor(Date.now() / 1000) * 1000;
    state.serverTime = now;
    state.routes[0]!.lastHeard = now - 120_000;
    const snapshot = barrier();
    await page.clock.setFixedTime(new Date(now + 2 * 86_400_000));
    await page.route('**/api/state', async route => {
      await snapshot.held;
      await route.fulfill({ json: state, headers: { Date: new Date(now).toUTCString() } });
    });
    const map = page.locator('#map');
    try {
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      // Layer initialization uses the device clock until the HTTP Date arrives.
      await expect(map).toHaveAttribute('data-eligible-routes', '0');
      await expect(map).toHaveAttribute('data-snapshot', 'pending');
      snapshot.release();
      await expect(map).toHaveAttribute('data-snapshot', 'ready');
      await expect(map).toHaveAttribute('data-eligible-routes', '1');
      await expect(map).toHaveAttribute('data-rendered-route-segments', '1');
      await expect(page.locator('html')).toHaveAttribute('data-fixture-streams-opened', '1');
    } finally {
      snapshot.release();
    }
  });

  test('a pending search resolves in place and retains keyboard focus', async ({ page }, info) => {
    await visualFixture(page);
    const snapshot = barrier();
    await page.route('**/api/state', async route => { await snapshot.held; await route.fallback(); });
    try {
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await page.locator('#find-button').click();
      const field = page.locator('#node-search');
      await field.fill('Alpha');
      await expect(page.locator('#node-search-results')).toContainText('Loading nodes');
      const follow = page.locator('#follow-button');
      await expect(follow).toBeDisabled();
      await expect(follow).toHaveAttribute('data-control-state', 'unavailable');
      snapshot.release();
      await expect(page.locator('.node-search-result')).toContainText('Visual Alpha');
      await expect(follow).toBeEnabled();
      await expect(follow).toHaveAttribute('data-control-state', 'off');
      await expect(field).toBeFocused();
      await page.screenshot({ path: info.outputPath('find.png') });
      await field.press('Enter');
      await expect(page.locator('#map')).toHaveAttribute('data-selected-node-id', 'visual-a');
    } finally {
      snapshot.release();
    }
  });

  for (const path of ['/netgraph/', '/terminal/']) test('one initial snapshot and stream for ' + path, async ({ page }) => {
    await visualFixture(page);
    let requests = 0, configs = 0;
    page.on('request', r => { if (new URL(r.url()).pathname === '/api/config') configs++; });
    page.on('request', request => { if (new URL(request.url()).pathname === '/api/state') requests++; });
    await page.goto(path);
    await expect(page.locator('html')).toHaveAttribute('data-fixture-streams-active', '1');
    await expect(page.locator('#status')).toHaveAttribute('title', /3 nodes/);
    expect(requests).toBe(1);
    expect(configs).toBe(path === '/terminal/' ? 1 : 0);
  });
});

test('@first-paint picks unclustered stations beyond the visible disc without painting hit targets', async ({ page }) => {
  const state = await visualFixture(page, 5);
  state.nodes[1]!.lng += 4;
  state.nodes[2]!.lng -= 4;
  await page.addInitScript(() => {
    window.addEventListener('cartolite-map-ready', e => {
      const map = (e as CustomEvent).detail.view.map;
      Object.assign(window, { stationTarget: () => {
        if (!map.getLayer('node-hit') || map.getPaintProperty('node-hit', 'circle-opacity') !== 0) return null;
        const feature = map.queryRenderedFeatures({ layers: ['nodes'] })
          .find((f: {properties: {id: string}}) => f.properties.id === 'visual-a');
        if (!feature) return null;
        const { x, y } = map.project(feature.geometry.coordinates);
        return { x, y };
      } });
    }, { once: true });
  });
  await page.goto('/');
  const target = () => page.evaluate(() => (window as unknown as { stationTarget?: () => {x:number; y:number} | null }).stationTarget?.() ?? null);
  await expect.poll(target).not.toBeNull();
  const point = (await target())!;
  await page.mouse.click(point.x + 16, point.y);
  await expect(page.locator('#map')).toHaveAttribute('data-selected-node-id', 'visual-a');
});

test('@first-paint keeps lone stations selectable next to grouped nodes', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'full-size overview');
  const state = await visualFixture(page, 5, false, 'clusters');
  state.nodes[2]!.lng -= 4;
  await page.addInitScript(() => {
    window.addEventListener('cartolite-map-ready', e => {
      const map = (e as CustomEvent).detail.view.map;
      Object.assign(window, { stations: () => {
        const layer = 'station-single';
        if (!map.getLayer(layer)) return null;
        const feature = map.queryRenderedFeatures({ layers: [layer] }).find((f: {properties: {id: string}}) => f.properties.id === 'visual-c');
        if (!feature || !map.queryRenderedFeatures({ layers: ['clusters'] }).length) return null;
        const { x, y } = map.project(feature.geometry.coordinates);
        return { x, y };
      } });
    }, { once: true });
  });
  await page.goto('/');
  const lone = () => page.evaluate(() => (window as unknown as { stations?: () => { x:number; y:number } | null }).stations?.() ?? null);
  await expect.poll(lone).not.toBeNull();
  const point = (await lone())!;
  await page.mouse.click(point.x, point.y);
  await expect(page.locator('#map')).toHaveAttribute('data-selected-node-id', 'visual-c');
});

test('@first-paint uses local role icons and keyless Mapzen relief at street scale', async ({ page }, info) => {
  const state = await visualFixture(page, 11, true, 'default');
  state.nodes[1]!.role = 'companion';
  state.nodes[2]!.role = 'room_server';
  const terrain: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.hostname === 'elevation-tiles-prod.s3.amazonaws.com') terrain.push(url.pathname + url.search);
  });
  await page.addInitScript(() => {
    window.addEventListener('cartolite-map-ready', e => {
      const map = (e as CustomEvent).detail.view.map;
      // Keep station updates pending to exercise a busy source. Street
      // symbols must still appear without a globally idle frame.
      const loaded = map.isSourceLoaded.bind(map);
      map.isSourceLoaded = (id: string) => id === 'nodes' && !map.getLayer('station-roles') ? false : loaded(id);
      Object.assign(window, { icons: () => map.getLayer('station-roles') &&
        map.queryRenderedFeatures({ layers: ['station-roles'] }).length > 0 &&
        ['repeater','companion','room_server','sensor'].every(role => map.hasImage('station-' + role)) });
    }, { once: true });
  });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => (window as unknown as { icons?: () => boolean }).icons?.()), { timeout: 15000 }).toBe(true);
  await expect.poll(() => terrain.length).toBeGreaterThan(0);
  expect(terrain.every(path => /^\/terrarium\/\d+\/\d+\/\d+\.png$/.test(path))).toBe(true);
  await expect(page.locator('#hillshade-button')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#terrain-button')).toHaveAttribute('aria-pressed', 'false');
  await page.screenshot({ path: info.outputPath('map-stations.png') });
});
