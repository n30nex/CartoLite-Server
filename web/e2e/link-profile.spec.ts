import { test, expect } from '@playwright/test';
import { visualFixture } from './visualFixtures';

for (const path of ['/', '/netgraph/']) {
  test('@terrain opens a real ground profile only on request ' + path, async ({ page }, info) => {
    await visualFixture(page, 10);
    if (info.project.name === 'mobile') await page.setViewportSize({width: 320, height: 640});
    let requests = 0;
    await page.route('**/terrarium/**', route => { requests++; return route.fallback(); });
    await page.goto(path);
    await page.locator('#find-button').click();
    await page.locator('#node-search').fill('Visual Alpha');
    await page.locator('.node-search-result').first().click();
    const sheet = page.locator('#node-inspector-sheet');
    await expect(sheet.locator('.inspect-connection').first()).toBeVisible();
    expect(requests).toBe(0);
    await sheet.locator('.inspect-connection').first().click();
    const card = sheet.locator('.link-profile');
    if (path !== '/') await card.locator('summary').click();
    await expect(card.locator('output')).toContainText('Peak 0 m');
    expect(requests).toBeGreaterThan(0);
    expect(requests).toBeLessThanOrEqual(6);
    const slider = card.getByRole('slider');
    await slider.press('Home');
    await expect(slider).toHaveAttribute('aria-valuetext', /^0\.00 km/);
    if (path === '/') await expect(page.locator('.profile-cursor')).toHaveCount(1);
    await slider.press('End');
    await expect(slider).not.toHaveAttribute('aria-valuetext', /^0\.00 km/);
    await expect.poll(() => sheet.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: info.outputPath('link-profile.png') });
    await card.locator('summary').click();
    await expect(page.locator('.profile-cursor')).toHaveCount(0);
    await expect(card.locator('canvas')).toHaveCount(0);
  });
}

test('@terrain failed samples can be retried without opening a second feed', async ({ page }) => {
  await visualFixture(page);
  let fail = true;
  await page.route('**/terrarium/**', route => fail ? route.abort() : route.fallback());
  await page.goto('/?node=visual-a');
  await page.locator('#node-inspector-sheet .inspect-connection').first().click();
  const card = page.locator('.link-profile');
  await expect(card.getByRole('status')).toContainText('Terrain unavailable');
  fail = false;
  await card.getByRole('button', { name: 'Retry' }).click();
  await expect(card.locator('output')).toContainText('Peak 0 m');
  await expect(page.locator('html')).toHaveAttribute('data-fixture-streams-opened', '1');
});
