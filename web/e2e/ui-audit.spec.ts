import { expect, test } from '@playwright/test';
import { visualFixture, visualPacket } from './visualFixtures';
import { graphFilters, graphFocus, graphRoutes, openDisplay, viewTool } from './dockControls';
import type { StateV2 } from '../src/types';


for (const path of ['/', '/terminal/', '/netgraph/']) {
  test(`server time keeps traffic and inspection readable after device clock changes ${path}`, async ({ page }) => {
    const snapshot = await visualFixture(page);
    const now = Math.floor(Date.now() / 1000) * 1000;
    snapshot.serverTime = now;
    snapshot.nodes = snapshot.nodes.map(node => ({ ...node, lastSeen: now - 120_000 }));
    snapshot.routes = snapshot.routes.map(route => ({ ...route, lastHeard: now - 120_000 }));
    await page.route('**/api/state', route => route.fulfill({ json: snapshot, headers: { Date: new Date(now).toUTCString() } }));
    await page.clock.setFixedTime(new Date(now + 2 * 86_400_000));
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(path);
    await expect(page.locator('html')).toHaveAttribute('data-fixture-stream', 'ready');
    if (path === '/' || path === '/terminal/') await expect(page.locator('#map')).toHaveAttribute('data-eligible-routes', '1');
    if (path === '/netgraph/') await expect(page.locator('#netgraph-stage')).toHaveAttribute('data-visible-routes', '1');
    for (const changed of [false, true]) {
      if (changed) { await page.keyboard.press('Escape'); await page.clock.setFixedTime(new Date(now - 2 * 86_400_000)); }
      await page.locator('#find-button').click();
      await page.locator('#node-search').fill('Visual Alpha');
      await page.locator('.node-search-result').first().click();
      await expect(page.locator('.node-inspector:visible')).toContainText('2m ago');
    }
    expect(errors).toEqual([]);
  });
}

test('invalid live kinds recover without playing or retaining malformed activity', async ({ page }) => {
  await visualFixture(page); await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-fixture-stream', 'ready');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('visual-packet', { detail: {
    seq: 1, id: 'malformed', at: Date.now(), payloadType: 'invalid kind', mode: 'route',
    segments: [{ routeId: 'visual-hop', fromId: 'visual-a', toId: 'visual-b' }],
  } })));
  await expect(page.locator('html')).toHaveAttribute('data-fixture-streams-opened', '2');
  await expect(page.locator('html')).toHaveAttribute('data-fixture-streams-active', '1');
  await expect(page.locator('#fatal')).toBeHidden();
  await visualPacket(page, 1, 'Text');
  await expect(page.locator('#packet-canvas')).toHaveAttribute('data-last-packet-kind', 'Text');
});

test.describe('UI audit', () => {
  for (const path of ['/', '/terminal/']) test(`Find refreshes a query entered before map resources finish ${path}`, async ({ page }) => {
    await visualFixture(page);
    let release!: () => void;
    const ready = new Promise<void>(resolve => { release = resolve; });
    await page.route(/carto\.streets\/v1\/tiles\.json|tiles\.openfreemap\.org\/planet/, async route => { await ready; await route.fallback(); });
    try {
      await page.goto(path); await expect(page.locator('#status-text')).toHaveText('Live');
      await page.locator('#find-button').click(); await page.locator('#node-search').fill('Visual Alpha');
    } finally { release(); }
    await expect(page.locator('.node-search-result').first()).toContainText('Visual Alpha');
  });

  test('Find and Ignore distinguish duplicate names and preserve a keyboard target across updates', async ({ page }, info) => {
    await page.setViewportSize({ width: 320, height: 640 });
    const state = await visualFixture(page);
    state.nodes[0]!.label = state.nodes[1]!.label = 'North';
    await page.addInitScript(() => {
      localStorage.setItem('cartolite:follow-ignore:v1', JSON.stringify(['visual-a', 'visual-b']));
    });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-fixture-stream', 'ready');
    await page.locator('#find-button').click();
    const input = page.locator('#node-search');
    await input.fill('North');
    await expect(page.locator('#find-panel .search-feedback')).toHaveText('Results shown · 2');
    const options = page.locator('#node-search-results');
    await expect(options.locator('.station-position')).toHaveCount(2);
    await expect(options.locator('[data-node-id="visual-b"]')).toContainText('43.5100, -80.2300');
    await input.press('ArrowDown');
    await expect(options.locator('[aria-selected="true"]')).toHaveCount(1);
    expect(await options.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: info.outputPath('duplicate-stations.png') });
    await input.press('Escape');
    await expect(page.locator('#find-button')).toBeFocused();

    await page.locator('#follow-button').click();
    await page.locator('#follow-ignore-button').click();
    const dialog = page.locator('#follow-ignore');
    const target = dialog.getByRole('button', { name: /Allow .*North.*43\.5100/ });
    await target.focus();
    const replaceList = (ids: string[]) => page.evaluate(next => {
      const key = 'cartolite:follow-ignore:v1';
      localStorage.setItem(key, JSON.stringify(next));
      window.dispatchEvent(new StorageEvent('storage', { key }));
    }, ids);
    await replaceList(['visual-b', 'visual-a']);
    await expect(target).toBeFocused();
    await page.evaluate(() => {
      Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 340 });
      Object.defineProperty(window.visualViewport!, 'offsetTop', { configurable: true, value: 0 });
      window.visualViewport!.dispatchEvent(new Event('resize'));
    });
    await expect.poll(() => dialog.evaluate(el => {
      const box = el.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= 340 && el.scrollWidth <= el.clientWidth + 1;
    })).toBe(true);
    await replaceList(['visual-a']);
    await expect(dialog.getByRole('button', { name: 'Done' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    await expect(page.locator('#follow-ignore-button')).toBeFocused();
    await expect(page.locator('html')).toHaveAttribute('data-fixture-streams-opened', '1');
  });

  for (const path of ['/', '/netgraph/', '/terminal/']) test(`Find reflects a newly connected node while staying open ${path}`, async ({ page }) => {
    await visualFixture(page); await page.goto(path);
    await expect(page.locator('html')).toHaveAttribute('data-fixture-stream', 'ready');
    await page.locator('#find-button').click(); await page.locator('#node-search').fill('New Arrival');
    await expect(page.locator('#node-search-results')).toContainText('No matching');
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('visual-node', { detail: { seq: 1, node: { id: 'arrival', label: 'New Arrival', role: 'repeater', observer: false, lat: 43.46, lng: -80.36, lastSeen: Date.now() } } }));
      window.dispatchEvent(new CustomEvent('visual-packet', { detail: { seq: 2, id: 'arrival-packet', at: Date.now(), payloadType: 'Advert', mode: 'route', segments: [{ routeId: 'arrival-hop', fromId: 'visual-a', toId: 'arrival' }] } }));
    });
    await expect(page.locator('.node-search-result').first()).toContainText('New Arrival');
    await expect(page.locator('#node-search')).toBeFocused();
  });

  for (const path of ['/', '/terminal/']) {
    test(`About closes with Escape without clearing the inspected node ${path}`, async ({ page }, info) => {
      await visualFixture(page); await page.goto(path);
      await page.locator('#find-button').click(); await page.locator('#node-search').fill('Visual Alpha');
      await page.locator('.node-search-result').first().click();
      await expect(page.locator('#map')).toHaveAttribute('data-selected-node-id', 'visual-a');
      await page.locator('#about-button').click();
      await page.screenshot({ path: info.outputPath('about-with-selection.png') });
      await page.keyboard.press('Escape');
      await expect(page.locator('#about-dialog')).not.toBeVisible();
      await expect(page.locator('#map')).toHaveAttribute('data-selected-node-id', 'visual-a');
      await expect(page.locator('#about-button')).toBeFocused();
    });

    test(`Back dismisses About without leaving the current view ${path}`, async ({ page }) => {
      await visualFixture(page); await page.goto(path);
      await page.locator('#about-button').click();
      await expect(page.locator('#about-dialog')).toBeVisible();
      await page.evaluate(() => history.back());
      await expect(page.locator('#about-dialog')).not.toBeVisible();
      expect(new URL(page.url()).pathname).toBe(path);
      await expect(page.locator('#about-button')).toBeFocused();
    });
  }

  test('dismissed tile errors stay quiet while a different problem remains recoverable', async ({ page }, info) => {
    await visualFixture(page);
    await page.addInitScript(() => window.addEventListener('cartolite-map-ready', event => {
      Object.assign(window, { auditMap: (event as CustomEvent).detail.view.map });
    }, { once: true }));
    await page.goto('/'); await expect(page.locator('#map')).toHaveAttribute('data-render-state', 'idle');
    const error = async (message: string) => page.evaluate(message => {
      (window as unknown as { auditMap: { fire: (name: string, event: { error: Error }) => void } }).auditMap.fire('error', { error: new Error(message) });
    }, message);
    await error('HTTP 503 tile https://fixture.invalid/?key=synthetic-browser-secret');
    const notice = page.locator('#map-notice'); await expect(notice).toBeVisible();
    await page.screenshot({ path: info.outputPath('recoverable-map-notice.png') });
    await page.getByRole('button', { name: 'Dismiss map notice' }).click();
    await error('HTTP 503 tile another fixture');
    await expect(notice).toBeHidden();
    await error('Terrain elevation could not load');
    await expect(notice).toBeVisible();
    await expect(notice).not.toContainText('synthetic-browser-secret');
    await expect(notice.getByRole('link', { name: 'Open Netgraph' })).toHaveAttribute('href', '/netgraph/');
  });

  test('empty Netgraph offers a direct region recovery without resetting the layout', async ({ page }, info) => {
    await visualFixture(page); await page.goto('/netgraph/');
    await expect(page.locator('#connected-count')).toHaveText('2');
    await graphFilters(page); await page.locator('#region-filter > summary').click();
    await page.locator('[data-none]').click(); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    const stage = page.locator('#netgraph-stage'), empty = page.locator('#empty-state');
    await expect(stage).toHaveAttribute('data-visible-routes', '0');
    await page.screenshot({ path: info.outputPath('empty-filter-recovery.png') });
    const spacing = await stage.getAttribute('data-region-spacing');
    await empty.getByRole('button', { name: 'Show all regions', exact: true }).click();
    await expect(stage).toHaveAttribute('data-visible-routes', '1');
    await expect(empty).toBeHidden();
    await expect(stage).toHaveAttribute('data-region-spacing', spacing!);
  });

  for (const older of [false, true]) test(`empty Netgraph recovers ${older ? 'older connections' : 'a focus with no internal links'}`, async ({ page }) => {
    await visualFixture(page);
    const now = Date.now();
    const state: StateV2 = {
      schemaVersion: 2, bootId: 'empty-fixture', seq: 0, serverTime: now,
      status: { feed: 'connected', activity: 'active', dropped: 0, version: 'test', gitSha: 'synthetic' },
      map: { center: [-79.4, 43.65], zoom: 8 },
      nodes: [
        { id: 'visual-a', label: 'Visual Alpha', lng: -79.4, lat: 43.65, role: 'repeater', observer: false, lastSeen: now },
        { id: 'visual-b', label: 'Visual Bravo', lng: -123.93, lat: 49.16, role: 'repeater', observer: false, lastSeen: now },
      ],
      routes: [{ id: 'visual-hop', fromId: 'visual-a', toId: 'visual-b', packetCount: 1, lastHeard: now - (older ? 7_200_000 : 0), intensity: 1, lastKind: 'Text', traffic: 1 }],
    };
    await page.route('**/api/state', route => route.fulfill({ json: state }));
    await page.goto('/netgraph/'); await expect(page.locator('#netgraph-app')).toHaveAttribute('data-loading', 'false');
    if (!older) {
      await page.locator('#find-button').click(); await page.locator('#node-search').fill('Visual Alpha');
      await page.locator('.node-search-result').first().click();
      await graphFocus(page, 'area');
    }
    const empty = page.locator('#empty-state'); await expect(empty).toBeVisible();
    await empty.getByRole('button', { name: older ? 'Use 24h window' : 'Clear focus', exact: true }).click();
    await expect(empty).toBeHidden();
    if (older) await expect(page.locator('#route-window')).toHaveValue('24h');
    else await expect(page.locator('#netgraph-stage')).toHaveAttribute('data-focus-mode', 'all');
  });

  for (const path of ['/', '/netgraph/', '/terminal/']) test(`Follow subject, countdown and actions stay visible in short landscape ${path}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await visualFixture(page); await page.goto(path);
    await expect(page.locator('html')).toHaveAttribute('data-fixture-stream', 'ready');
    if (path !== '/netgraph/') {
      const credits = page.locator('.maplibregl-ctrl-attrib-inner');
      const toggle = page.locator('.maplibregl-ctrl-attrib-button');
      await expect(toggle).toBeVisible();
      await expect(credits).toContainText('OpenFreeMap');
      await expect(credits).toBeHidden();
      await toggle.click();
      await expect(credits).toBeVisible();
      await expect(page.locator('#map')).toHaveAttribute('data-render-state', 'idle', { timeout: 15_000 });
      await expect(credits).toBeVisible();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    }
    await page.locator('#follow-button').click(); await visualPacket(page, 1);
    const card = page.locator('#follow-card'); await expect(card).toContainText('Visual Alpha');
    if (path !== '/netgraph/') await expect(page.locator('.maplibregl-ctrl-attrib-inner')).toBeHidden();
    for (const large of [false, true]) {
      if (large) {
        await viewTool(page, '#display-button,#display-shortcut');
        await page.getByLabel('Text size', { exact: true }).selectOption('large');
        await page.keyboard.press('Escape');
        await expect(card).toBeVisible();
      }
      if (path !== '/netgraph/') {
        await expect.poll(() => page.locator('.maplibregl-ctrl-attrib-button').evaluate(button => {
          const box = button.getBoundingClientRect();
          const follow = document.getElementById('follow-card')!.getBoundingClientRect();
          return box.left >= follow.right + 4 && button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
        })).toBe(true);
      }
      await page.screenshot({ path: info.outputPath(large ? 'follow-short-landscape-large.png' : 'follow-short-landscape.png') });
      const visible = await card.evaluate(card => {
        const box = card.getBoundingClientRect();
        return [...card.querySelectorAll<HTMLElement>('header button,.follow-actions button,.follow-copy strong,.follow-copy span,footer')].every(element => {
          const rect = element.getBoundingClientRect();
          return rect.top >= box.top && rect.bottom <= box.bottom && rect.left >= box.left && rect.right <= box.right
            && element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        });
      });
      expect(visible).toBe(true);
    }
  });
});


test.describe('UI audit controls', () => {
  for (const path of ['/', '/netgraph/', '/terminal/']) test(`help preserves selection, closes with Back/Escape and fits enlarged phone layouts ${path}`, async ({ page }, info) => {
    await visualFixture(page);
    await page.addInitScript(() => {
      for (const key of ['cartolite:display:v1', 'cartolite-server:display:v1']) localStorage.setItem(key, JSON.stringify({ textSize: 'large', theme: 'light', basemap: 'light', motion: 'reduced' }));
    });
    await page.goto(path);
    await page.locator('#find-button').click(); await page.locator('#node-search').fill('Visual Alpha');
    await page.locator('.node-search-result').first().click();
    const scene = page.locator(path === '/netgraph/' ? '#netgraph-stage' : '#map');
    for (const [width, height] of [[320, 568], [568, 320]]) {
      await page.setViewportSize({ width: width!, height: height! });
      await expect(page.locator('html')).toHaveAttribute('data-mobile-dock', 'true');
      await expect(page.locator('#view-panel #help-button')).toHaveCount(1);
      await viewTool(page, '#help-button');
      const dialog = page.locator('#about-dialog'); await expect(dialog).toBeVisible();
      await expect(dialog).toHaveJSProperty('scrollTop', 0);
      await expect(dialog).toContainText('Observer-only');
      await page.screenshot({ path: info.outputPath(`help-${width}.png`) });
      expect(await dialog.evaluate(element => { const box = element.getBoundingClientRect(); return box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight; })).toBe(true);
      await dialog.click({ position: { x: 4, y: 60 } }); await expect(dialog).toBeVisible();
      await dialog.evaluate(element => { element.scrollTop = element.scrollHeight; });
      const close = dialog.locator('header button');
      expect(await close.evaluate(element => { const r = element.getBoundingClientRect(), box = element.closest('dialog')!.getBoundingClientRect(); return r.top >= box.top && r.bottom <= box.bottom && element.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })).toBe(true);
      await page.keyboard.press('Escape'); await expect(dialog).toBeHidden();
      await expect(scene).toHaveAttribute('data-selected-node-id', 'visual-a');
      await expect(page.locator('#view-button')).toBeFocused();
      await viewTool(page, '#help-button'); await expect(dialog).toBeVisible();
      await page.evaluate(() => history.back()); await expect(dialog).toBeHidden();
      expect(new URL(page.url()).pathname).toBe(path);
      await expect(scene).toHaveAttribute('data-selected-node-id', 'visual-a');
    }
    await viewTool(page, '#help-button');
    await expect(page.locator('#about-dialog')).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 800 });
    const compact = await page.evaluate(() => matchMedia('(max-width: 900px), (pointer: coarse)').matches);
    await expect(page.locator('html')).toHaveAttribute('data-mobile-dock', String(compact));
    await page.keyboard.press('Escape'); await expect(page.locator('#about-dialog')).toBeHidden();
    await expect(page.locator(compact ? '#view-button' : path === '/netgraph/' ? '#display-button' : '#display-shortcut')).toBeFocused();
    await expect(scene).toHaveAttribute('data-selected-node-id', 'visual-a');
  });

  test('Terminal exposes its own palette while preserving the saved ordinary map style', async ({ page }, info) => {
    await visualFixture(page);
    await page.addInitScript(() => {
      for (const key of ['cartolite:display:v1', 'cartolite-server:display:v1']) if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ theme: 'light', basemap: 'streets', preset: 'dashed' }));
    });
    await page.goto('/terminal/'); await expect(page.locator('#terminal-map')).toBeVisible();
    await openDisplay(page);
    await expect(page.locator('#basemap-style')).toBeHidden(); await expect(page.locator('#interface-theme')).toBeHidden();
    for (const [palette, colour] of [['ansi', 'rgb(114, 255, 207)'], ['green', 'rgb(141, 255, 176)'], ['amber', 'rgb(255, 209, 138)']]) {
      await page.getByLabel('Terminal palette').selectOption(palette!);
      // The recovery editor keeps fixed readable colours; the route preview follows traffic ink.
      await expect(page.locator('.terminal-settings legend')).toHaveCSS('color', 'rgb(121, 248, 196)');
      await expect(page.locator('.route-preview')).toHaveCSS('color', colour!);
      await expect(page.locator('.route-preview')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    }
    const note = page.locator('.terminal-basemap-note');
    const help = page.locator('.display-settings details.control-help[data-help="display"] > summary');
    await expect(note).toBeHidden();
    await help.click();
    await expect(note).toBeVisible();
    await page.screenshot({ path: info.outputPath('terminal-display.png') });
    await page.keyboard.press('Escape');
    await expect(note).toBeHidden();
    await expect(help).toBeFocused();
    await expect(page.locator('#layers-panel')).toBeVisible();
    await page.goto('/'); await openDisplay(page);
    await expect(page.locator('#basemap-style')).toHaveValue('streets');
    await expect(page.locator('#interface-theme')).toHaveValue('light');
    await expect(page.getByLabel('Route style', { exact: true })).toHaveValue('dashed');
  });

  test('active graph filters remain visible and clear without resetting route visibility or layout', async ({ page }, info) => {
    await visualFixture(page); await page.goto('/netgraph/');
    await expect(page.locator('#connected-count')).toHaveText('2');
    await openDisplay(page); await page.locator('.graph-layout > summary').click();
    await page.getByLabel('Region spacing', { exact: true }).press('ArrowRight');
    await expect(page.locator('#netgraph-stage')).toHaveAttribute('data-region-spacing', '1.1');
    await page.keyboard.press('Escape');
    await page.locator('#find-button').click(); await page.locator('#node-search').fill('Visual Alpha');
    await page.locator('.node-search-result').first().click();
    await graphFocus(page, 'component');
    await expect(page.locator('#graph-scope')).toContainText('Component focus');
    await graphRoutes(page);
    const spacing = await page.locator('#netgraph-stage').getAttribute('data-region-spacing');
    await graphFilters(page); await page.locator('#region-filter > summary').click();
    await page.locator('[data-none]').click(); await page.keyboard.press('Escape');
    if (await page.locator('html').getAttribute('data-mobile-dock') === 'true') await page.keyboard.press('Escape');
    await expect(page.locator('#graph-scope')).toContainText('0 regions');
    await expect(page.locator('#graph-scope')).toContainText('Routes hidden');
    await page.screenshot({ path: info.outputPath('active-view-filters.png') });
    expect(await page.locator('#graph-scope').evaluate(element => {
      const box = element.getBoundingClientRect();
      return document.getElementById('netgraph-stage')!.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    })).toBe(true);
    await graphFilters(page); await page.locator('#region-filter > summary').click(); await page.locator('[data-clear-view]').click();
    await expect(page.locator('#connected-count')).toHaveText('2');
    await expect(page.locator('#graph-routes-button')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByLabel('Topology focus')).toHaveValue('all');
    await expect(page.locator('#netgraph-stage')).toHaveAttribute('data-region-spacing', spacing!);
    await expect(page.locator('#graph-scope')).toHaveText('Routes hidden');
    await page.keyboard.press('Escape');
    if (await page.locator('#display-panel').isVisible()) await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(page.locator('html')).toHaveAttribute('data-mobile-dock', 'true');
    await graphFilters(page); await page.locator('#region-filter > summary').click();
    const firstRegion = page.locator('.region-checks input').first();
    await firstRegion.uncheck(); await firstRegion.check();
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await page.locator('#find-button').click(); await page.locator('#node-search').fill('Visual Alpha');
    await page.locator('.node-search-result').first().click(); await graphFocus(page, 'component');
    await expect(page.locator('#graph-scope')).toContainText('Component focus');
    const selectedRegions=await page.locator('.region-checks input:checked').count();
    expect(selectedRegions).toBeGreaterThan(0);
    await expect(page.locator('#graph-scope')).toContainText(`${selectedRegions} ${selectedRegions===1?'region':'regions'}`);
    await openDisplay(page); await page.getByLabel('Text size', { exact: true }).selectOption('large'); await page.keyboard.press('Escape');
    await page.locator('#follow-button').click(); await visualPacket(page, 1);
    await expect(page.locator('#follow-card')).toContainText('Visual Alpha');
    await expect.poll(() => page.evaluate(() => {
      const summary = document.getElementById('graph-summary')!.getBoundingClientRect();
      return ['follow-card', 'topbar', 'find-button'].every(id => {
        const other = document.getElementById(id)!.getBoundingClientRect();
        return summary.right <= other.left || other.right <= summary.left
          || summary.bottom <= other.top || other.bottom <= summary.top;
      });
    })).toBe(true);
    await page.screenshot({ path: info.outputPath('active-scope-follow.png') });
  });

  for (const path of ['/', '/netgraph/', '/terminal/']) test(`voice browsing stays silent and M mutes without interfering with Find ${path}`, async ({ page }, info) => {
    await visualFixture(page); await page.goto(path); await expect(page.locator('#status-text')).toHaveText('Live');
    await page.locator('#sound-button').click();
    const scene = page.locator('#sound-scene'), original = await scene.inputValue();
    await page.getByRole('button', { name: 'Next voice', exact: true }).click();
    await expect(scene).not.toHaveValue(original); await expect(page.locator('#sound-state')).toHaveText('Off');
    await page.getByRole('button', { name: 'Previous voice', exact: true }).click(); await expect(scene).toHaveValue(original);
    await page.getByRole('button', { name: 'Preview voice', exact: true }).click(); await expect(page.locator('#sound-state')).toHaveText('Off');
    await page.screenshot({ path: info.outputPath('voice-browsing.png') });
    await page.locator('#sound-toggle').click(); await expect(page.locator('#sound-state')).toHaveText('On');
    const sound = page.locator('#sound-button');
    await expect(sound).toHaveAttribute('data-control-state', 'active');
    const volume = page.locator('#sound-volume');
    const initialVolume = await volume.inputValue();
    await volume.fill('0');
    await expect(sound).toHaveAttribute('data-control-state', 'muted');
    await expect(sound).toHaveAttribute('aria-description', 'Muted');
    await expect(page.locator('#sound-panel-state')).toHaveText('Muted');
    await volume.fill(initialVolume);
    await expect(sound).toHaveAttribute('data-control-state', 'active');
    await page.getByRole('button', { name: 'Close sound settings' }).click();
    await page.locator('#find-button').click(); await page.locator('#node-search').press('m');
    await expect(page.locator('#sound-state')).toHaveText('On');
    await page.keyboard.press('Escape'); await page.keyboard.press('m');
    await expect(page.locator('#control-toast')).toHaveText('Sound muted');
    await expect(sound).toHaveAttribute('data-control-state', 'muted');
    await expect(page.locator('#sound-state')).toHaveText('Off');
    await expect(page.locator('#status-text')).toHaveText('Live');
  });
});
