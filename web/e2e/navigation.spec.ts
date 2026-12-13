import { expect, test } from '@playwright/test';
import { visualFixture } from './visualFixtures';
import { openViewMenu, switchView } from './dockControls';

const views = ['Map', 'Netgraph', 'Terminal'];

test('one view picker keeps keyboard access and a selected node through all three views', async ({page}) => {
  test.setTimeout(60_000);
  await visualFixture(page);
  await page.goto('/');
  const root = page.locator('html');
  const button = page.locator('#view-button');
  const panel = page.locator('#view-panel');
  const links = panel.locator('.dock-views > a.view-link');
  await expect(root).toHaveAttribute('data-fixture-stream','ready');
  await expect(panel).toBeHidden();
  await button.press('ArrowDown');
  await expect(links).toHaveText(views);
  await expect(links.first()).toBeFocused();
  await expect(links.locator('svg[aria-hidden="true"]')).toHaveCount(3);
  await page.keyboard.press('End');
  await expect(links.last()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(links.first()).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(links.last()).toBeFocused();
  await page.keyboard.press('Home');
  await expect(links.first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(button).toBeFocused();
  await openViewMenu(page);
  await page.keyboard.press('/');
  await expect(panel).toBeHidden();
  await expect(page.locator('#node-search')).toBeFocused();
  await page.locator('#node-search').fill('Visual Alpha');
  await expect(page.locator('.node-search-result mark').first()).toHaveText('Visual Alpha');
  await page.locator('.node-search-result').first().click();
  await expect(page.locator('#map')).toHaveAttribute('data-selected-node-id', 'visual-a');
  await openViewMenu(page);
  for (const [index, path] of ['/', '/netgraph/', '/terminal/'].entries()) {
    await expect(links.nth(index)).toHaveAttribute('href', path + '?node=visual-a');
  }
  for (const [view, path] of [['Netgraph', '/netgraph/'], ['Terminal', '/terminal/'], ['map', '/']] as const) {
    await switchView(page, view);
    await expect.poll(() => new URL(page.url()).pathname).toBe(path);
    await expect(page.locator(view === 'Netgraph' ? '#netgraph-stage' : '#map'))
      .toHaveAttribute('data-selected-node-id', 'visual-a', { timeout: 10_000 });
    expect(new URL(page.url()).searchParams.get('node')).toBe('visual-a');
    await expect(page.locator('.node-inspector:visible')).toContainText('Visual Alpha');
    await expect(panel).toBeHidden();
    await expect(root).toHaveAttribute('data-fixture-streams-active', '1');
    await expect(panel.locator('[aria-current="page"]')).toHaveText(view === 'map' ? 'Map' : view);
  }
});

test('dismiss or reselect a view without reloading, opening another feed or changing normal 3D', async ({page}) => {
  await visualFixture(page);
  await page.goto('/netgraph/');
  await expect(page.locator('html')).toHaveAttribute('data-fixture-stream', 'ready');
  const stage = page.locator('#netgraph-stage');
  await expect(stage).toHaveAttribute('data-render-state', 'idle');
  await page.locator('#graph-3d-button').click();
  await expect(stage).toHaveAttribute('data-view-mode', '3d');
  const session = () => page.evaluate(() => ({ origin: performance.timeOrigin, feeds: document.documentElement.dataset.fixtureStreamsOpened }));
  const before = await session();
  await openViewMenu(page);
  await expect.poll(() => page.evaluate(() => history.state?.cartolitePanel)).toBe('view-panel');
  await page.goBack();
  await expect(page.locator('#view-panel')).toBeHidden();
  await expect(page.locator('#view-button')).toBeFocused();
  await switchView(page, 'Netgraph');
  await expect(page.locator('#view-panel')).toBeHidden();
  await expect(page.locator('#view-button')).toBeFocused();
  await expect(stage).toHaveAttribute('data-view-mode', '3d');
  await expect(page.locator('html')).toHaveAttribute('data-fixture-streams-active', '1');
  expect(await session()).toEqual(before);
});

test('retired bookmarks land on Map with only the public node and one feed', async ({page, request}, info) => {
  const retired = ['chronoscope', 'firehose', 'pachinko'];
  if (info.project.name === 'desktop') {
    for (const name of retired) {
      const response = await request.get(`/${name}/?node=visual-a&experiment=old`, { maxRedirects: 0 });
      expect(response.status()).toBe(308);
      expect(new URL(response.headers().location!, response.url()).href).toBe(new URL('/?node=visual-a', response.url()).href);
    }
  }
  await visualFixture(page);
  await page.goto('/chronoscope/?node=visual-a&experiment=old');
  expect(new URL(page.url()).pathname).toBe('/');
  expect(new URL(page.url()).search).toBe('?node=visual-a');
  await expect(page.locator('#map')).toHaveAttribute('data-selected-node-id', 'visual-a', { timeout: 10_000 });
  await expect(page.locator('html')).toHaveAttribute('data-fixture-streams-active', '1');
  await expect(page.locator('#terrain-shortcut')).toHaveAttribute('aria-pressed', 'false');
  await openViewMenu(page);
  await expect(page.locator('#view-panel .dock-views a')).toHaveText(views);
});
