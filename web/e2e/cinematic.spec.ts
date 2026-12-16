import { switchView } from './dockControls';
import { expect, test } from '@playwright/test';
import { visualFixture, visualPacket } from './visualFixtures';
import { openMapOptions } from './mapControls';

test('compact map corners and dock fit desktop and touch screens', async ({page},info) => {
  const desktop=info.project.name==='desktop';
  await page.setViewportSize(desktop ? {width:1304,height:902} : info.project.name==='mobile-landscape' ? {width:568,height:320} : {width:320,height:640});
  await page.emulateMedia({reducedMotion:'reduce'});
  await visualFixture(page); await page.goto('/');
  await expect(page.locator('#map')).toHaveAttribute('data-render-state','idle');
  const shortcut=page.locator('#terrain-shortcut');
  await expect(shortcut).toBeVisible();
  if(await page.locator('#regions-button').count()) {
    await openMapOptions(page); await page.locator('#regions-button').click(); await page.keyboard.press('Escape');
    await expect(page.locator('#region-legend > summary')).toContainText('Regions in view');
  }
  const dock=await page.locator('.controls').boundingBox();
  const legend=await page.locator('#legend').boundingBox();
  const credits=await page.locator('.maplibregl-ctrl-attrib').boundingBox();
  const size=page.viewportSize()!;
  for(const box of [dock,legend,credits]) {
    expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x+box!.width).toBeLessThanOrEqual(size.width);
    expect(box!.y+box!.height).toBeLessThanOrEqual(size.height);
  }
  if(desktop) {
    expect(dock!.height).toBeLessThanOrEqual(42);
    expect(legend!.x).toBeLessThanOrEqual(12);
    expect(size.height-legend!.y-legend!.height).toBeLessThanOrEqual(16);
    expect(legend!.width).toBeLessThanOrEqual(220);
    expect(legend!.x+legend!.width).toBeLessThan(dock!.x);
    expect(credits!.width).toBeLessThanOrEqual(230);
    expect(credits!.x).toBeGreaterThan(dock!.x+dock!.width);
  } else {
    const target=await shortcut.boundingBox();
    expect(target!.width).toBeGreaterThanOrEqual(44); expect(target!.height).toBeGreaterThanOrEqual(44);
  }
  await page.screenshot({path:info.outputPath('compact-map-dock.png')});
  const attribution=page.locator('.maplibregl-ctrl-attrib-button');
  if(await page.locator('.maplibregl-ctrl-attrib-inner').isVisible()) await attribution.click();
  await attribution.press('Enter'); await expect(page.locator('.maplibregl-ctrl-attrib-inner')).toBeVisible();
  await openMapOptions(page); await page.locator('#basemap-style').selectOption('light'); await page.keyboard.press('Escape');
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  await page.screenshot({path:info.outputPath('compact-map-daylight.png')});
  await attribution.press('Enter');
  await switchView(page, 'Netgraph');
  await expect(page.locator('#connected-count')).toHaveText('2');
  await expect(shortcut).toHaveCount(0);
  if(desktop) expect((await page.locator('.controls').boundingBox())!.height).toBeLessThanOrEqual(42);
  await page.screenshot({path:info.outputPath('compact-netgraph-dock.png')});
});

test('cinematic preferences migrate and layer combinations are reversible', async ({page},info) => {
  await visualFixture(page); await page.goto('/');
  await expect(page.locator('#map')).toHaveAttribute('data-render-state','idle');
  await openMapOptions(page);
  await expect(page.getByLabel('Effects intensity')).toHaveValue('spectacle');
  const windowBefore=await page.getByLabel('Route age window').inputValue();
  const before=await page.locator('#routes-button').getAttribute('aria-pressed');
  await page.getByRole('button',{name:'Activity',exact:true}).click();
  await expect(page.locator('#routes-button')).toHaveAttribute('aria-pressed','false');
  await expect(page.locator('#live-packets-button')).toHaveAttribute('aria-pressed','true');
  await expect(page.getByLabel('Route age window')).toHaveValue(windowBefore);
  await page.getByRole('button',{name:'Undo',exact:true}).click();
  await expect(page.locator('#routes-button')).toHaveAttribute('aria-pressed',before!);
  await page.getByLabel('Text size').selectOption('large');
  await page.getByLabel('Motion preference').selectOption('reduced');
  await page.getByLabel('Effects intensity').selectOption('calm');
  await page.keyboard.press('Escape');
  await expect(page.locator('html')).toHaveAttribute('data-motion','reduced');
  await page.reload(); await openMapOptions(page);
  await expect(page.getByLabel('Text size')).toHaveValue('large');
  await expect(page.getByLabel('Effects intensity')).toHaveValue('calm');
  const box=await page.locator('#layers-panel').boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x+box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(box!.y+box!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  await page.screenshot({path:info.outputPath('cinematic-accessible-controls.png')});
  await page.keyboard.press('Escape');
  const credits=page.locator('.maplibregl-ctrl-attrib-button');
  if(await page.locator('.maplibregl-ctrl-attrib-inner').isVisible())await credits.click();
  await credits.click();
  await expect(page.locator('.maplibregl-ctrl-attrib-inner')).toBeVisible();
  await credits.click();
});

for (const tilted of [false, true]) test(`GPU live effects survive context loss with Canvas fallback (${tilted ? '3D' : 'top-down'})`, async ({page},info) => {
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await visualFixture(page);await page.goto('/netgraph/');
  await expect(page.locator('html')).toHaveAttribute('data-fixture-stream','ready');
  if (tilted) { await page.locator('#graph-3d-button').click(); await expect(page.locator('#netgraph-stage')).toHaveAttribute('data-view-mode', '3d'); }
  await visualPacket(page,1,'Text');
  await expect(page.locator('#netgraph-stage')).toHaveAttribute('data-effects-renderer','webgl2');
  await page.screenshot({path:info.outputPath('netgraph-gpu-packet.png')});
  await page.locator('.gpu-packet-canvas').evaluate(element => (element as HTMLCanvasElement).getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext());
  await visualPacket(page,2,'Advert');
  await expect(page.locator('#netgraph-stage')).toHaveAttribute('data-effects-renderer','canvas2d');
  await expect.poll(()=>page.locator('#packet-canvas').evaluate(element=>{const c=element as HTMLCanvasElement;return c.getContext('2d')!.getImageData(0,0,c.width,c.height).data.some((v,i)=>i%4===3&&v>30);})).toBe(true);
  await page.screenshot({path:info.outputPath('netgraph-canvas-fallback.png')});
  expect(errors).toEqual([]);
});

test('selected public node stays selected across views and browser Back closes menus', async ({page}) => {
  await visualFixture(page);await page.goto('/');
  await expect(page.locator('#map')).toHaveAttribute('data-render-state','idle');
  await page.locator('#find-button').click(); await page.locator('#node-search').fill('Visual Alpha');
  await page.getByRole('option',{name:/Visual Alpha/}).click();
  await expect(page.locator('#map')).toHaveAttribute('data-selected-node-id','visual-a');
  await switchView(page, 'Netgraph');
  await expect(page.locator('.node-inspector')).toHaveAttribute('data-node-id','visual-a');
  await page.locator('#display-button').click();await expect(page.locator('#display-panel')).toBeVisible();
  await page.goBack();await expect(page.locator('#display-panel')).toBeHidden();
  await expect(page).toHaveURL(/netgraph/);
  await expect(page.locator('.node-inspector')).toBeVisible();
  await page.goBack();
  await expect(page.locator('#node-inspector-sheet')).toBeHidden();
  await page.goBack();
  await expect(page.locator('#map .maplibregl-canvas')).toHaveCount(1);
  await expect(page.locator('#map')).toHaveAttribute('data-render-state','idle');
});

test('rapidly reopening Finder after selection keeps its input available', async ({page}) => {
  await visualFixture(page);await page.goto('/');
  await expect(page.locator('#map')).toHaveAttribute('data-render-state','idle');
  for (const name of ['Visual Alpha','Visual Bravo','Visual Alpha']) {
    await page.locator('#find-button').click(); await page.locator('#node-search').fill(name);
    await page.getByRole('option',{name:new RegExp(name)}).click();
  }
  await expect(page.locator('#map')).toHaveAttribute('data-selected-node-id','visual-a');
});

test('the Android shell owns keep-awake instead of a second browser lock', async ({page}) => {
  await visualFixture(page);
  await page.addInitScript(()=>Object.defineProperty(navigator,'userAgent',{get:()=> 'Mozilla/5.0 CartoLiteAndroid/1.1.0'}));
  for(const path of ['/','/netgraph/']) { await page.goto(path); await expect(page.locator(path==='/'?'#app':'#netgraph-app')).toHaveAttribute('data-screen-awake','native'); }
});

test('Netgraph Follow holds ten seconds, filters a selected node and waits honestly', async ({page},info) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await visualFixture(page);await page.goto('/netgraph/?node=visual-a');
  await expect(page.locator('#netgraph-stage')).toHaveAttribute('data-selected-node-id','visual-a');
  await expect(page.locator('html')).toHaveAttribute('data-fixture-stream','ready');
  await page.clock.install();await page.clock.pauseAt(new Date(Date.now()+1000));
  await page.getByRole('button',{name:/Follow$/,exact:false}).click();
  const card=page.locator('#follow-card');
  await expect(card).toBeVisible();
  await card.getByLabel('Follow scope').selectOption('node');
  await visualPacket(page,1,'Text');
  await expect(card.locator('[data-detail]')).toHaveText('Text · 1 confirmed hop');
  await expect(card.locator('output')).toHaveText('10s');
  await page.clock.fastForward(4000);await visualPacket(page,2,'Advert');
  await expect(card.locator('output')).toHaveText('6s');
  await expect(card.locator('[data-detail]')).toContainText('Text');
  await page.clock.fastForward(6000);
  await expect(card.locator('[data-detail]')).toContainText('Advert');
  await card.getByRole('button',{name:'Hold',exact:true}).click();
  await page.clock.fastForward(11000);
  await expect(card.locator('[data-state]')).toContainText('Held');
  await expect(page.locator('#follow-button')).toHaveAttribute('data-control-state', 'held');
  await visualPacket(page,3,'Trace');
  await card.getByRole('button',{name:'Next',exact:true}).click();
  await expect(card.locator('[data-detail]')).toContainText('Trace');
  await expect(page.locator('#follow-button')).toHaveAttribute('data-control-state', 'active');
  await page.screenshot({path:info.outputPath('netgraph-follow.png')});
  await card.getByRole('button',{name:'Inspect',exact:true}).click();
  await expect(page.locator('.node-inspector')).toBeVisible();
  await page.getByRole('button',{name:'Close node details',exact:true}).click();
  await expect(card).toBeVisible();
  await card.getByRole('button',{name:'Next',exact:true}).click();
  await expect(card.locator('[data-title]')).toHaveText('Waiting for activity');
  await expect(card.getByRole('button',{name:'Inspect',exact:true})).toBeDisabled();
  // A confirmed link that does not touch the captured node must not be selected.
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('visual-packet',{detail:{seq:4,id:'unrelated',at:Date.now(),payloadType:'Text',mode:'route',segments:[{routeId:'other',fromId:'visual-b',toId:'visual-c'}]}})));
  await expect(card.locator('[data-title]')).toHaveText('Waiting for activity');
  await card.getByLabel('Follow scope').focus();await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
});


for (const path of ['/', '/netgraph/']) test(`Follow dwell ignores wall-clock corrections ${path}`, async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Elapsed-time behaviour is shared; phone controls have their own journeys');
  await visualFixture(page); await page.emulateMedia({ reducedMotion: 'reduce' });
  const now = Date.now(); await page.clock.setFixedTime(new Date(now));
  await page.goto(path);
  await expect(page.locator('html')).toHaveAttribute('data-fixture-stream', 'ready');
  await page.locator('#follow-button').click();
  await visualPacket(page, 1, 'Text');
  const card = page.locator('#follow-card');
  await expect(card).toContainText('Text');
  await visualPacket(page, 2, 'Advert');
  await page.clock.setFixedTime(new Date(now + 86_400_000));
  await expect.poll(async () => Number.parseInt(await card.locator('output').innerText())).toBeLessThan(10);
  await expect(card).toContainText('Text');
  await expect.poll(async () => Number.parseInt(await card.locator('output').innerText())).toBeGreaterThan(5);
  await page.clock.setFixedTime(new Date(now - 86_400_000));
  await card.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(card).toContainText('Advert');
});

test('Follow skips a noisy node, persists across views and allows undo', async ({page}, info) => {
  await visualFixture(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-fixture-stream', 'ready');
  await page.locator('#follow-button').click();
  const card = page.locator('#follow-card');
  const picker = page.locator('#follow-ignore');
  await visualPacket(page, 1, 'Text');
  await expect(card).toContainText('Visual Alpha');
  await page.locator('#follow-ignore-button').click();
  await picker.getByRole('button', { name: /Ignore .*Visual Bravo/ }).click();
  await expect(card).toContainText('Waiting for activity');
  await expect(picker.getByRole('button', { name: /Allow .*Visual Bravo/ })).toBeVisible();
  await expect(picker.getByRole('button', { name: 'Done' })).toBeInViewport();
  await page.screenshot({ path: info.outputPath('follow-ignore.png') });
  await picker.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('#follow-ignore-button')).toContainText('1');
  expect(await page.evaluate(() => localStorage.getItem('cartolite:follow-ignore:v1'))).toBe('["visual-b"]');
  await page.goto('/netgraph/');
  await expect(page.locator('html')).toHaveAttribute('data-fixture-stream', 'ready');
  await page.locator('#follow-button').click();
  await visualPacket(page, 1, 'Text');
  await expect(card).toContainText('Waiting for activity');
  await page.locator('#follow-ignore-button').click();
  await picker.locator('input').fill('Bravo');
  await picker.getByRole('button', { name: /Allow .*Visual Bravo/ }).click();
  await picker.getByRole('button', { name: 'Done' }).click();
  await visualPacket(page, 2, 'Advert');
  await expect(card).toContainText('Advert');
});

for (const path of ['/', '/terminal/', '/netgraph/']) test(`snapshot replacement clears old Follow and motion on ${path}`, async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Shared synthetic stream recovery');
  await visualFixture(page, 9);
  await page.goto(path);
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-fixture-stream', 'ready');
  if (path === '/netgraph/') await expect(page.locator('#netgraph-stage')).toHaveAttribute('data-ready', 'true');
  else await expect(page.locator('#map')).toHaveAttribute('data-render-state', 'idle');
  await page.locator('#follow-button').click();
  const card = page.locator('#follow-card');
  await visualPacket(page, 1, 'Text');
  await expect(card).toContainText('Text');
  await visualPacket(page, 2, 'Advert');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('visual-hello', { detail: { bootId: 'new-session', seq: 0 } })));
  await expect(html).toHaveAttribute('data-fixture-streams-opened', '2');
  await expect(html).toHaveAttribute('data-fixture-streams-active', '1');
  await expect(card.locator('.follow-copy')).toContainText('Waiting for activity');
  await expect(card.locator('output')).toBeEmpty();
  const effects = page.locator(path === '/netgraph/' ? '#netgraph-stage' : '#packet-canvas');
  await expect(effects).toHaveAttribute('data-residue-count', '0');
  await expect(effects).toHaveAttribute(path === '/netgraph/' ? 'data-active-packets' : 'data-active-count', '0');
  await visualPacket(page, 1, 'Trace');
  await expect(card.locator('.follow-copy')).toContainText('Trace');
});
