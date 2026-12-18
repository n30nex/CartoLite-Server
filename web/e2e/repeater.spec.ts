import { expect, test } from '@playwright/test';
import { visualFixture } from './visualFixtures';

test('Repeater details keep directory observations separate from local links', async ({ page }, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 640 });
  const state = await visualFixture(page);
  const now = state.serverTime;
  state.nodes.push(
    { ...state.nodes[0]!, id: 'visual-d', label: 'Visual Delta', lng: -80.44 },
    { ...state.nodes[0]!, id: 'visual-e', label: 'Visual Echo', lng: -80.36 },
  );
  // Bravo is newest, Charlie is farthest and Echo has the most observations.
  // Delta is reported only by the directory, never part of the local topology.
  state.routes.push(
    { ...state.routes[0]!, id: 'ac', toId: 'visual-c', lastHeard: now - 60_000 },
    { ...state.routes[0]!, id: 'ae', toId: 'visual-e', lastHeard: now - 90_000, packetCount: 32 },
  );
  const requests: string[] = [];
  await page.route('**/api/repeaters/**', route => {
    const request = route.request();
    const url = new URL(request.url());
    requests.push(request.method() + ' ' + url.pathname + url.search);
    return route.fulfill({ json: {
      id: 'visual-a', status: 'matched',
      beacon: { minFirmwareVersion: '1.14.0+', supportsMultibytePaths: true },
      site: { hardware: 'RAK4631', iata: 'YKF', fetchedAt: now }, siteSource: 'beacon',
      scopes: { id: 'visual-a', scopes: [], reports: [
        { source: 'mqtt-self', at: now, list: true, entries: [{ name: '#example', at: now }] },
      ] },
      peers: [{ id: 'visual-d', lastSeen: now, observations: 23, snr: 7.5 }],
    } });
  });
  await page.goto('/?node=visual-a');
  const open = page.locator('.node-inspector .repeater-open');
  await expect(open).toHaveAccessibleName('Repeater details');
  await expect(page.locator('.node-inspector .neighbor-row')).toHaveCount(3);
  expect(requests).toEqual([]);
  await page.screenshot({ path: info.outputPath('repeater-card.png') });
  await open.press('Enter');

  const dialog = page.locator('dialog.repeater-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('#repeater-source')).toContainText('RAK4631');
  await expect(dialog).toContainText('Beacon');
  await expect(dialog).toContainText('Visual Delta');
  await expect.poll(() => dialog.evaluate(el => {
    const box = el.getBoundingClientRect();
    return box.left >= -1 && box.top >= -1 && box.right <= innerWidth + 1
      && box.bottom <= innerHeight + 1 && el.scrollWidth <= el.clientWidth + 1;
  })).toBe(true);
  await page.screenshot({ path: info.outputPath('repeater-details.png') });

  const siteButton = dialog.locator('[aria-controls="repeater-source"]');
  if (await siteButton.isVisible()) {
    await expect(dialog.locator('#repeater-source')).toBeHidden();
    await siteButton.click();
    await expect(dialog.locator('#repeater-source')).toBeVisible();
    await page.screenshot({ path: info.outputPath('repeater-site.png') });
  }
  await dialog.locator('.scope-inspector summary').click();
  await expect(dialog.locator('.scope-inspector')).toContainText('#example');
  if (await siteButton.isVisible()) await dialog.locator('[aria-controls="repeater-local"]').click();
  const links = dialog.locator('.repeater-link');
  await expect(links).toHaveCount(3);
  await expect(links.first()).toContainText('Visual Bravo');
  const sort = dialog.locator('.repeater-sort');
  await sort.selectOption('distance');
  await expect(links.first()).toContainText('Visual Charlie');
  await sort.selectOption('observations');
  await expect(links.first()).toContainText('Visual Echo');
  await sort.selectOption('recent');
  await expect(links.first()).toContainText('Visual Bravo');
  const search = dialog.locator('.repeater-search');
  await search.fill('charlie');
  await expect(links).toHaveCount(1);
  await expect(links).toContainText('Visual Charlie');
  await search.clear();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
  await expect(page.locator('.node-inspector .neighbor-row')).toHaveCount(3);
  expect(requests).toEqual(['GET /api/repeaters/visual-a']);
  await expect(page.locator('html')).toHaveAttribute('data-fixture-streams-opened', '1');
});

for (const path of ['/netgraph/', '/terminal/']) {
  test('Repeater details can select an observed neighbour from ' + path, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'Desktop view integration');
    await visualFixture(page);
    await page.route('**/api/repeaters/**', route => route.fulfill({ json: { id: 'visual-a', status: 'local' } }));
    await page.goto(path + '?node=visual-a');
    await page.locator('.node-inspector .repeater-open').click();
    const dialog = page.locator('dialog.repeater-dialog');
    await expect(dialog.locator('#repeater-source')).toContainText('Local observations only.');
    await dialog.locator('.link-target').click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('.node-inspector')).toHaveAttribute('data-node-id', 'visual-b');
    await expect(page.locator('html')).toHaveAttribute('data-fixture-streams-opened', '1');
  });
}

test('Direct MeshMapper lookup recovers without Beacon or a new feed', async ({ page }, info) => {
  const french = info.project.name === 'mobile';
  if (french) {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.addInitScript(() => localStorage.setItem('cartolite:language:v1', 'fr-CA'));
  }
  const { serverTime } = await visualFixture(page);
  let requests = 0;
  await page.route('**/api/repeaters/visual-a', route => route.fulfill({ json: {
    id: 'visual-a', status: 'local',
    ...(++requests === 1 ? { meshMapperStatus: 'unavailable' } : {
      meshMapperStatus: 'matched', siteSource: 'meshmapper',
      site: { hardware: 'Example Radio', iata: 'XYZ', fetchedAt: serverTime, heightM: 12, scopes: ['#example'],
        discovery: { n: 42, newest: serverTime, p50Km: 15, p95Km: 22, maxKm: 35 } },
    }),
  } }));
  await page.goto('/?node=visual-a');
  await page.locator('.node-inspector .repeater-open').click();
  const dialog = page.locator('dialog.repeater-dialog');
  const source = dialog.locator('#repeater-source');
  await expect(dialog).toBeVisible();
  const siteButton = dialog.locator('[aria-controls="repeater-source"]');
  if (await siteButton.isVisible()) await siteButton.click();
  await expect(source).toContainText(french ? 'Accès direct à MeshMapper indisponible.' : 'Direct MeshMapper lookup unavailable.');
  await expect(source).not.toContainText(/Beacon|Local observations|Observations locales/);
  await source.locator('.radio-retry').click();
  await expect(source.locator('h3')).toHaveText(french ? 'MeshMapper · Accès direct' : 'MeshMapper · Direct');
  await expect(source).toContainText('Example Radio');
  await expect(source).toContainText('#example');
  await expect(source.locator('.radio-status, .radio-retry')).toHaveCount(0);
  await source.locator('summary').click();
  await expect(source.locator('.measured-range')).toContainText('42');
  await expect(dialog.locator('.repeater-link')).toContainText('Visual Bravo');
  await expect(page.locator('html')).toHaveAttribute('data-fixture-streams-opened', '1');
  expect(requests).toBe(2);
  await page.screenshot({ path: info.outputPath('meshmapper-direct.png') });
});

test('Beacon imports stay labelled when the regional lookup has no match', async ({ page }) => {
  const { serverTime } = await visualFixture(page);
  await page.route('**/api/repeaters/visual-a', route => route.fulfill({ json: {
    id: 'visual-a', status: 'matched', meshMapperStatus: 'unmatched', beacon: { minFirmwareVersion: '1.14.0+' },
    siteSource: 'beacon', site: { hardware: 'Example Radio', fetchedAt: serverTime },
  } }));
  await page.goto('/?node=visual-a');
  await page.locator('.node-inspector .repeater-open').click();
  const source = page.locator('#repeater-source');
  await expect(source).toContainText('MeshMapper via Beacon');
  await expect(source).toContainText('No match in this MeshMapper region.');
  await expect(source).not.toContainText('MeshMapper · Direct');
  await expect(source.locator('.radio-retry')).toHaveCount(0);
});

test('Repeater details retain local links when the directory is unavailable', async ({ page }) => {
  await visualFixture(page);
  await page.route('**/api/repeaters/**', route => route.fulfill({ status: 503, body: 'synthetic upstream error' }));
  await page.goto('/?node=visual-a');
  const open = page.locator('.node-inspector .repeater-open');
  await open.click();
  const dialog = page.locator('dialog.repeater-dialog');
  await expect(dialog.locator('#repeater-source')).toContainText(/unavailable/i);
  await expect(dialog).not.toContainText('synthetic upstream error');
  await expect(dialog.locator('.repeater-link')).toContainText('Visual Bravo');
  await dialog.locator('.repeater-close').click();
  await expect(dialog).toBeHidden();
  await expect(open).toBeVisible();
  const topPanel = () => page.evaluate(() => history.state?.cartolitePanel);
  await expect.poll(topPanel).toBe('node-inspector-sheet');
  await open.click();
  await expect.poll(topPanel).toBe('repeater-dialog');
  await page.evaluate(() => history.back());
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
  await expect(page.locator('html')).toHaveAttribute('data-fixture-streams-opened', '1');
});
