import { expect,test } from '@playwright/test';
import { visualFixture, visualPacket } from './visualFixtures';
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
  test(`Visual polish top-right Find, dock actions and current view fit every screen ${path}`, async ({ page }, info) => {
    const size = info.project.name === 'desktop' ? { width: 1440, height: 900 }
      : info.project.name === 'mobile-landscape' ? { width: 568, height: 320 } : { width: 320, height: 720 };
    await page.setViewportSize(size);
    await visualFixture(page);
    await page.goto(path);
    await expect(page.locator('html')).toHaveAttribute('data-fixture-stream', 'ready');
    await expect(page.locator(path === '/netgraph/' ? '#netgraph-stage' : '#map'))
      .toHaveAttribute('data-render-state', 'idle', { timeout: 10_000 });
    const find = page.locator('#find-button');
    await expect(find).toBeEnabled();
    await expect(find).toHaveAttribute('aria-keyshortcuts', '/');
    const controls = ['#follow-button', path === '/netgraph/' ? '#graph-3d-button' : '#terrain-shortcut', '#sound-button'];
    for (const id of controls) {
      const button = page.locator('.controls ' + id);
      await expect(button).toHaveAttribute('data-control-state', id === '#sound-button' ? 'muted' : 'off');
      await expect(button.locator('svg').first()).toBeVisible();
      await expect(button).toHaveAccessibleName(/\S/);
    }
    // Find must be reachable alongside the legend, scope toggle and live counts.
    await expect.poll(() => find.evaluate(trigger => {
      const box = trigger.getBoundingClientRect();
      const clear = [...document.querySelectorAll('#topbar,#legend-toggle,#graph-summary,.scope-quick,.maplibregl-ctrl-attrib')].every(el => {
        const other = el.getBoundingClientRect();
        return !other.width || !other.height || other.right <= box.left || box.right <= other.left
          || other.bottom <= box.top || box.bottom <= other.top;
      });
      return clear && box.top >= 0 && box.top <= 24 && box.right <= innerWidth && innerWidth - box.right <= 24
        && box.width >= 44 && box.height >= 44
        && trigger.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    })).toBe(true);
    const view = path.split('/')[1] || 'map';
    await page.screenshot({ path: info.outputPath(`controls-${view}.png`) });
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
    await page.screenshot({ path: info.outputPath(`picker-${view}.png`) });
    await panel.getByRole('button', { name: 'Close view menu' }).click();
    await expect(page.locator('#view-button')).toBeFocused();

    await page.keyboard.press('/');
    const input = page.locator('#node-search');
    await expect(input).toBeFocused();
    await input.fill('Visual Alpha');
    const result = page.locator('#node-search-results [role="option"]');
    await expect(result).toHaveCount(1);
    await expect(result).toContainText('Visual Alpha');
    await input.press('ArrowDown');
    await expect(result).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => page.locator('#find-panel').evaluate(element => {
      const box = element.getBoundingClientRect();
      const dock = document.querySelector('.controls')!.getBoundingClientRect();
      return box.left >= 0 && box.top >= 0 && box.right <= innerWidth + .5 && box.bottom < dock.top
        && element.scrollWidth <= element.clientWidth + 1;
    })).toBe(true);
    await page.screenshot({ path: info.outputPath(`find-${view}.png`) });
    await input.press('Escape');
    await expect(find).toBeFocused();
    await expect(find).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('html')).toHaveAttribute('data-fixture-streams-opened', '1');
  });
}

for (const path of ['/', '/netgraph/']) {
  test('Visual polish silent layer and route samples stay inside the panel ' + path, async ({page}, info) => {
    await visualFixture(page, 10.2, true);
    await page.goto(path);
    const root = page.locator('html');
    await expect(root).toHaveAttribute('data-fixture-stream', 'ready');
    const stage = page.locator(path === '/netgraph/' ? '#netgraph-stage' : '#map');
    await expect(stage).toHaveAttribute('data-render-state', 'idle');
    if (path === '/') {
      await page.locator('#layers-summary').click();
      await expect(page.locator('#routes-button .layer-sample')).toBeVisible();
      await page.screenshot({path:info.outputPath('layer-picker.png')});
      await page.keyboard.press('Escape');
    }
    await openDisplay(page);
    const panel = page.locator(path === '/' ? '#layers-panel' : '#display-panel');
    const scene = panel.locator('[data-choice="streets"]');
    await scene.evaluate(el => el.scrollIntoView({block:'center'}));
    await scene.click();
    await expect(scene).toHaveAttribute('aria-pressed','true');
    // Switching dark to light must never leave dark ink on a fading dark panel.
    const panelTransitions = await panel.evaluate(el => getComputedStyle(el).transitionProperty.split(',').map(p => p.trim()));
    expect(panelTransitions).not.toContain('background-color');
    await expect(stage).toHaveAttribute('data-render-state', 'idle');
    if (path !== '/') await page.screenshot({path:info.outputPath('graph-picker.png')});
    const presets = panel.locator('[data-samples="preset"]');
    await expect(presets.getByRole('button')).toHaveCount(6);
    await presets.evaluate(el => el.scrollIntoView({block:'center'}));
    const crisp = presets.locator('[data-choice="crisp"]');
    await crisp.focus();
    await page.keyboard.press('ArrowRight');
    const neon = presets.locator('[data-choice="neon"]');
    await expect(neon).toBeFocused();
    await expect(crisp).toHaveAttribute('aria-pressed','true');
    await page.keyboard.press('Enter');
    await expect(panel.locator('[data-display="preset"]')).toHaveValue('neon');
    await expect(neon).toHaveAttribute('aria-pressed','true');
    if (path === '/') await page.screenshot({path:info.outputPath('route-picker.png')});
    expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect(root).toHaveAttribute('data-fixture-streams-opened','1');
  });
}

for (const [path, view] of [['/', 'map'], ['/netgraph/', 'netgraph'], ['/terminal/', 'terminal']] as const) {
  test('Visual polish live counter, signal arcs and view art ' + view, async ({page}, info) => {
    const artwork = new Set<string>();
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (/\/(?:signal-sky|cartolite-cover)[^/]*\.(?:jpe?g|webp|avif|png)$/i.test(path)) artwork.add(path);
    });
    await visualFixture(page, 10.2, true);
    await page.goto(path);
    const root = page.locator('html');
    const badge = page.locator('#topbar .signal-tally');
    const stage = page.locator(view === 'netgraph' ? '#netgraph-stage' : '#map');
    await expect(root).toHaveAttribute('data-fixture-stream', 'ready');
    await expect(stage).toHaveAttribute('data-render-state', 'idle');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveAttribute('data-total', '0');
    await expect(badge).toHaveAttribute('data-sweeping', 'false');
    expect([...artwork]).toEqual([]);
    for (const [i, kind] of ['Advert','Trace','Text','ACK','Control'].entries()) {
      await visualPacket(page, i + 1, kind);
      await page.waitForTimeout(175);
    }
    await expect(badge).toHaveAttribute('data-total', '5');
    if (info.project.name === 'desktop') {
      await expect(badge).toHaveAttribute('data-sweeping', 'true');
      expect(await badge.locator('canvas').evaluate(element => {
        const c = element as HTMLCanvasElement;
        return c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data.some((n, i) => i % 4 === 3 && n > 40);
      })).toBe(true);
    }
    await page.screenshot({path: info.outputPath(view === 'map' ? 'live-signal.png' : 'live-signal-' + view + '.png')});
    await page.emulateMedia({reducedMotion:'reduce'});
    await expect(root).toHaveAttribute('data-motion','reduced');
    await visualPacket(page, 6, 'Text');
    await expect(badge).toHaveAttribute('data-total', '6');
    await expect(badge).toHaveAttribute('data-sweeping', 'false');
    expect([...artwork]).toEqual([]);
    const art = page.locator('#view-panel .signal-sky');
    if (info.project.name === 'desktop') {
      await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
      await openViewMenu(page);
      await expect(art).toBeHidden();
      expect([...artwork]).toEqual([]);
      await page.keyboard.press('Escape');
      await expect(page.locator('#view-button')).toBeFocused();
      await page.emulateMedia({ forcedColors: 'none', reducedMotion: 'reduce' });
    }
    await openViewMenu(page);
    if (page.viewportSize()!.height > 540) {
      await expect(art).toBeVisible();
      const banner = await art.evaluate(async el => {
        const img = new Image();
        img.src = getComputedStyle(el).backgroundImage.split('"')[1]!;
        await img.decode();
        return { path: new URL(img.src).pathname, width: img.naturalWidth, height: img.naturalHeight };
      });
      expect(banner.path).toContain('/signal-sky-' + view);
      expect(banner.width).toBeGreaterThanOrEqual(800);
      expect(banner.width / banner.height).toBeCloseTo(3, 2);
      expect([...artwork]).toEqual([banner.path]);
    } else {
      await expect(art).toBeHidden();
      expect([...artwork]).toEqual([]);
    }
    await page.screenshot({path: info.outputPath(view === 'map' ? 'signal-views.png' : 'signal-views-' + view + '.png')});
    await expect(root).toHaveAttribute('data-fixture-streams-opened','1');
    await page.keyboard.press('Escape');
    await expect(page.locator('#view-button')).toBeFocused();
  });
}
