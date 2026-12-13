import { expect,test } from '@playwright/test';
import { visualFixture } from './visualFixtures';
import { openDisplay,openViewMenu } from './dockControls';

test('Visual polish Terminal recovery controls survive an unreadable custom palette',async({page},info)=>{
  await visualFixture(page,10.2,true);await page.goto('/terminal/');await expect(page.locator('#map')).toHaveAttribute('data-render-state','idle');
  await openDisplay(page);await page.getByText('Element colours',{exact:true}).click();
  await page.getByLabel('Terminal colour element').selectOption('ink');await page.getByLabel('Terminal colour hex').fill('#050b10');
  await expect(page.locator('html')).toHaveAttribute('data-terminal-recovery','true');
  const close=page.locator('#layers-panel .panel-close,#layers-panel [aria-label="Close map options"]').first();
  await expect(close).toBeVisible();
  // Test readable contrast, not a particular browser's transition/interpolated shade.
  await expect.poll(()=>close.evaluate(el=>{
    const luminance=(colour:string)=>colour.match(/[\d.]+/g)!.slice(0,3).map(Number).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i]!,0);
    const ink=luminance(getComputedStyle(el).color),background=luminance(getComputedStyle(el.closest('header')!).backgroundColor);
    return(Math.max(ink,background)+.05)/(Math.min(ink,background)+.05);
  })).toBeGreaterThanOrEqual(4.5);
  await close.click();await openDisplay(page);
  await expect(page.getByRole('button',{name:'Reset Terminal display',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Reset Terminal display',exact:true}).click();await expect(page.locator('html')).toHaveAttribute('data-terminal-recovery','false');
  await page.screenshot({path:info.outputPath('terminal-recovery-polished.png')});
});

test('Visual polish Netgraph uses the bottom dock without a phantom attribution gap',async({page},info)=>{
  test.skip(info.project.name!=='desktop');await visualFixture(page);await page.goto('/netgraph/');await expect(page.locator('html')).toHaveAttribute('data-fixture-stream','ready');await expect(page.locator('#netgraph-stage')).toHaveAttribute('data-total-nodes','3');await expect(page.locator('#netgraph-stage')).toHaveAttribute('data-render-state','idle');await page.waitForTimeout(200);
  const dock=(await page.locator('.controls').boundingBox())!;expect(page.viewportSize()!.height-dock.y-dock.height).toBeLessThanOrEqual(20);
  await page.screenshot({path:info.outputPath('netgraph-dock-polished.png')});
});

for (const path of ['/', '/netgraph/', '/terminal/']) {
  test(`Visual polish view picker fits every screen and marks the current view ${path}`, async ({ page }, info) => {
    const size = info.project.name === 'desktop' ? { width: 1440, height: 900 }
      : info.project.name === 'mobile-landscape' ? { width: 568, height: 320 } : { width: 320, height: 720 };
    await page.setViewportSize(size);
    await visualFixture(page);
    await page.goto(path);
    await expect(page.locator('html')).toHaveAttribute('data-fixture-stream', 'ready');
    await openViewMenu(page);
    const panel = page.locator('#view-panel');
    await expect(panel.locator('.view-link')).toHaveText(['Map', 'Netgraph', 'Terminal']);
    await expect(panel.locator('[aria-current="page"]')).toHaveAttribute('href', path);
    await panel.evaluate(async el => { await Promise.all(el.getAnimations().map(animation => animation.finished)); });
    const bounds = (await panel.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.y).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(size.width + .5);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(size.height + .5);
    const targets = await panel.locator('.view-link').evaluateAll(links => links.map(link => link.getBoundingClientRect().toJSON()));
    for (const [i, box] of targets.entries()) {
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      for (const other of targets.slice(i + 1)) {
        expect(box.right <= other.left || other.right <= box.left || box.bottom <= other.top || other.bottom <= box.top).toBe(true);
      }
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`picker-${path.split('/')[1] || 'map'}.png`) });
    await panel.getByRole('button', { name: 'Close view menu' }).click();
    await expect(page.locator('#view-button')).toBeFocused();
  });
}
