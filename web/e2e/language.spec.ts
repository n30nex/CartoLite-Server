import { expect, test } from '@playwright/test';
import { openMapOptions } from './mapControls';
import { visualFixture } from './visualFixtures';

test('@terrain Canadian French follows open views without reconnecting or changing a selection', async ({ page, context }, info) => {
  test.skip(info.project.name !== 'desktop', 'paired desktop tabs');
  await visualFixture(page);
  await page.goto('/?node=visual-a');
  const inspector = page.locator('.node-inspector:visible').first();
  await expect(page.locator('html')).toHaveAttribute('data-fixture-stream', 'ready');
  const graph = await context.newPage();
  await visualFixture(graph);
  await graph.goto('/netgraph/');
  await expect(graph.locator('html')).toHaveAttribute('data-fixture-stream', 'ready');
  await page.bringToFront();
  await expect(inspector).toContainText('Visual Alpha');
  await openMapOptions(page);
  const select = page.locator('select[data-language]');
  await expect(select).toHaveValue('en');
  await select.selectOption('fr-CA');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr-CA');
  await expect(page.locator('#find-button')).toHaveAccessibleName('Trouver un nœud');
  await expect(page.locator('#roads-button')).toHaveAttribute('aria-label', 'Routes');
  await expect(page.locator('#routes-button')).toHaveAttribute('aria-label', 'Trajets');
  await expect(page.locator('#layers-close')).toHaveAccessibleName('Fermer les options');
  await expect(graph.locator('#find-button')).toHaveAccessibleName('Trouver');
  for (const tab of [page, graph]) await expect(tab.locator('#sound-button')).toHaveAttribute('aria-description', 'Muet');
  await expect(graph.locator('select[data-language]')).toHaveValue('fr-CA');
  await page.locator('#layers-close').click();
  await expect(inspector).toContainText('Visual Alpha');
  await expect(inspector).toContainText('Dernier signal');
  await page.screenshot({ path: info.outputPath('map-french.png') });
  await graph.bringToFront();
  await graph.locator('#display-button').click();
  await graph.locator('select[data-language]').selectOption('en');
  await expect(page.locator('#roads-button')).toHaveAttribute('aria-label', 'Roads');
  await expect(page.locator('#routes-button')).toHaveAttribute('aria-label', 'Routes');
  await expect(page.locator('#find-button')).toHaveAccessibleName('Find a node');
  for (const tab of [page, graph]) await expect(tab.locator('#sound-button')).toHaveAttribute('aria-description', 'Muted');
  await expect(inspector).toContainText('Last seen');
  for (const tab of [page, graph]) {
    await expect(tab.locator('html')).toHaveAttribute('data-fixture-streams-opened', '1');
  }
  await graph.close();
});

test('@terrain saved language fits a narrow screen and leaves search results untouched', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'narrow touch viewport');
  await page.setViewportSize({ width: 320, height: 650 });
  const state = await visualFixture(page);
  state.nodes[0]!.label = 'Routes';
  await page.route('**/api/state', route => route.fulfill({ json: state }));
  await page.addInitScript(() => localStorage.setItem('cartolite:language:v1', 'fr-CA'));
  await page.goto('/');
  await expect(page.locator('#map')).toHaveAttribute('data-render-state', 'idle', { timeout: 20_000 });
  await openMapOptions(page);
  const select = page.getByRole('combobox', { name: 'Langue', exact: true });
  await expect(select).toHaveValue('fr-CA');
  await select.scrollIntoViewIfNeeded();
  const rect = await select.boundingBox();
  expect(rect!.x).toBeGreaterThanOrEqual(0);
  expect(rect!.x + rect!.width).toBeLessThanOrEqual(320);
  await page.screenshot({ path: info.outputPath('mobile-french.png') });
  await page.locator('#layers-close').click();
  await page.locator('#find-button').click();
  await page.locator('#node-search').fill('Routes');
  await expect(page.locator('#node-search-results')).toContainText('Routes');
  await page.evaluate(() => {
    window.dispatchEvent(new StorageEvent('storage', { key: 'cartolite:language:v1', newValue: 'bogus' }));
  });
  await expect(page.locator('html')).toHaveAttribute('lang','en');
  await expect(page.locator('#node-search-results')).toContainText('Routes');
});
