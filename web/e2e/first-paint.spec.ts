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
      console.log('First mesh paint with provider held', info.project.name, marks);
      await info.attach('first-paint-ms', { body: JSON.stringify(marks), contentType: 'application/json' });
    } finally {
      scripts.release();
      tiles.release();
    }
    await page.waitForLoadState('load');
    await expect(page.locator('#map')).toHaveAttribute('data-render-state', 'idle');
    expect(snapshots).toBe(1);
    expect(configs).toBe(1);
    await expect(page.locator('#status')).toHaveAttribute('title', '3 nodes · 1 route');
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
      snapshot.release();
      await expect(page.locator('.node-search-result')).toContainText('Visual Alpha');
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
