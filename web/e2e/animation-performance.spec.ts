import { expect, test } from '@playwright/test';
import { visualFixture, visualPacket } from './visualFixtures';
import { openDisplay } from './dockControls';

test.describe.configure({ retries: 0 });

for (const path of ['/', '/terminal/', '/netgraph/']) {
  test(`@animation-perf ${path} keeps packet drawing idle until real traffic arrives`, async ({page}, info) => {
    test.skip(!['desktop', 'mobile-webkit'].includes(info.project.name));
    await visualFixture(page);
    await page.addInitScript(() => {
      let frames = 0;
      Object.defineProperty(window, '__packetFrames', { get: () => frames });
      const clear = CanvasRenderingContext2D.prototype.clearRect;
      CanvasRenderingContext2D.prototype.clearRect = function (...args) {
        if (this.canvas.id === 'packet-canvas') frames++;
        return clear.apply(this, args);
      };
    });
    await page.goto(path);
    const graph = path === '/netgraph/';
    await expect(page.locator(graph ? '#netgraph-stage' : '#map')).toHaveAttribute('data-render-state', 'idle', {timeout: 10_000});
    await expect(page.locator('html')).toHaveAttribute('data-fixture-stream', 'ready');
    const frames = () => page.evaluate(() => (window as unknown as { __packetFrames: number }).__packetFrames);
    await page.waitForTimeout(800);
    const before = await frames();
    await page.waitForTimeout(1_100);
    expect(await frames(), 'no continuous packet redraw while idle').toBe(before);
    await visualPacket(page, 1, 'Text');
    await expect(page.locator(graph ? '#netgraph-stage' : '#packet-canvas')).toHaveAttribute('data-last-packet-kind', 'Text');
    await expect.poll(frames).toBeGreaterThan(before);
    await info.attach('idle-work', { body: JSON.stringify({ path, idleFrameIncrease: 0 }), contentType: 'application/json' });
  });
}

test('@animation-perf Netgraph applies explicit graphics quality to its animation surface', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await visualFixture(page);
  await page.addInitScript(() => Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2 }));
  await page.goto('/netgraph/');
  const stage = page.locator('#netgraph-stage');
  await expect(stage).toHaveAttribute('data-render-state', 'idle');
  await openDisplay(page);
  // Preserve the renderer's existing 1.5 DPR ceiling on a 2x display.
  for (const [preference, mode, ratio] of [['economy', 'low', 1], ['high', 'full', 1.5]] as const) {
    await page.getByLabel('Graphics quality', { exact: true }).selectOption(preference);
    await expect(stage).toHaveAttribute('data-quality-mode', mode);
    await expect.poll(() => page.locator('#packet-canvas').evaluate((canvas: HTMLCanvasElement) => canvas.width / canvas.getBoundingClientRect().width)).toBe(ratio);
  }
});
