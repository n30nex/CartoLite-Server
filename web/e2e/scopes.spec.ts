import { expect, test, type Page } from '@playwright/test';
import { visualFixture, visualPacket } from './visualFixtures';
import { openMapOptions } from './mapControls';
import type { ScopeSnapshot } from '../src/types';

test.describe.configure({ retries: 0 });

for (const viewport of [{width:1280,height:800},{width:390,height:844}]) test(`@scopes scope layer keeps workers, focus, live traffic and compact controls at ${viewport.width}px`,async({page},testInfo)=>{
  await page.setViewportSize(viewport);
  const state=await visualFixture(page,10.2,true);
  const errors: string[]=[]; page.on('pageerror',error=>errors.push(error.message));
  const now=Date.now();
  const snapshot: ScopeSnapshot={schemaVersion:1,serverTime:now,since:now-600000,sessionStart:now-600000,lastGap:now-600000,connected:true,nodes:[
    {id:'visual-a',scopes:[{name:'$constructor',repeats:[2,8,20],heard:[0,0,0],first:now-600000,last:now}],reports:[{source:'mqtt-self',at:now,list:true,entries:[{name:'#__proto__',at:now}]}]},
    {id:'visual-b',scopes:[{name:'#YKF',repeats:[1,4,10],heard:[0,0,0]}],reports:[]},
    {id:'visual-c',scopes:[{name:'?',repeats:[3,3,3],heard:[0,0,0]}],reports:[{source:'mqtt-neighbor',list:true,entries:[]}]},
  ]};
  await page.route('**/api/scopes',route=>route.fulfill({json:snapshot}));
  await page.addInitScript(()=>window.addEventListener('cartolite-map-ready',event=>{
    (window as unknown as {scopeTestView:unknown}).scopeTestView=(event as CustomEvent).detail.view;
  }));
  const started=Date.now();
  await page.goto('/');
  const map=page.locator('#map');
  await expect(map).toHaveAttribute('data-render-state','idle',{timeout:10_000});
  expect(Date.now()-started,'map startup retains the established first-view budget').toBeLessThan(10_000);
  await expect(map).toHaveAttribute('data-scope-cluster-properties','false');
  const quick=page.locator('#scopes-button');
  await expect(quick).toBeVisible();
  await quick.click();
  await expect(quick).toHaveAttribute('aria-pressed','true');
  await expect(map).toHaveAttribute('data-scope-density','true');
  await quick.press('Space');
  await expect(quick).toHaveAttribute('aria-pressed','false');
  await expect(map).toHaveAttribute('data-scope-density','false');
  await openMapOptions(page);
  await page.getByRole('button',{name:'Repeater scopes'}).click();
  await page.getByLabel('Scope evidence window',{exact:true}).selectOption('6');
  await page.locator('.scope-density').click();
  await expect(map).toHaveAttribute('data-scope-density','false');
  await page.locator('.scope-regions').click();
  await expect(map).toHaveAttribute('data-scope-regions','grid');
  await page.locator('.scope-density').click();
  await expect(map).toHaveAttribute('data-scope-density','true');
  await page.screenshot({path:testInfo.outputPath(`scope-layers-${viewport.width}.png`)});
  await expect(map).toHaveAttribute('data-scope-render-state','ready');
  await expect(map).toHaveAttribute('data-scope-cluster-properties','true');
  await page.locator('#layers-close').click();
  await expect(page.locator('html')).toHaveAttribute('data-fixture-stream','ready');
  const featureCount=()=>page.evaluate(()=>{
    const view=(window as unknown as {scopeTestView:{map:{querySourceFeatures:(id:string)=>{properties:{id:string}}[]}}}).scopeTestView;
    return new Set(view.map.querySourceFeatures('nodes').map(f=>f.properties.id)).size;
  });
  await expect.poll(featureCount).toBe(state.nodes.length);
  await page.locator('#scope-legend > summary').click();
  await expectScopeContrast(page);
  await expect(page.locator('#scope-legend button[data-scope="$constructor"]')).toBeVisible();
  const reportRow=page.locator('#scope-legend button[data-scope="#__proto__"]');
  await reportRow.click();
  await expect(reportRow).toHaveAttribute('aria-pressed','true');
  await expect.poll(()=>page.evaluate(()=>{
    const view=(window as unknown as {scopeTestView:{map:import('maplibre-gl').Map}}).scopeTestView;
    const rendered=view.map.queryRenderedFeatures({layers:['scope-members']});
    return [...new Set(rendered.map(f=>f.properties.id))];
  })).toEqual(['visual-a']);
  await page.screenshot({path:testInfo.outputPath(`scope-focus-${viewport.width}.png`)});
  await page.locator('#scope-legend button[data-scope="$constructor"]').click();
  await openMapOptions(page);
  await page.getByLabel('Scope focus mode',{exact:true}).selectOption('isolate');
  await page.getByLabel('Scope evidence window',{exact:true}).selectOption('1');
  await page.locator('#layers-close').click();
  await expect.poll(featureCount).toBe(1);
  await visualPacket(page,1,'Text');
  await expect(page.locator('#packet-canvas')).toBeVisible();
  await expect(page.locator('#packet-canvas')).toHaveAttribute('data-last-packet-kind','Text');
  await expect(page.locator('html')).toHaveAttribute('data-fixture-streams-opened','1');
  await page.reload();
  await expect(map).toHaveAttribute('data-render-state','idle',{timeout:10_000});
  await expect(map).toHaveAttribute('data-scope-focus','$constructor');
  await expect(map).toHaveAttribute('data-scope-regions','grid');
  await expect(quick).toHaveAttribute('aria-pressed','true');
  await expect.poll(featureCount).toBe(1);
  await openMapOptions(page);
  await page.getByRole('button',{name:'Show all',exact:true}).click();
  await page.locator('#basemap-style').selectOption('light');
  await expect(map).toHaveAttribute('data-scope-render-state','ready');
  await expect.poll(featureCount).toBe(3);
  if (await page.locator('#clusters-button').getAttribute('aria-pressed') !== 'true') await page.locator('#clusters-button').click();
  const bounds=await page.locator('#layers-panel').boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0); expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(viewport.width);
  expect(bounds!.y+bounds!.height).toBeLessThanOrEqual(viewport.height);
  await page.locator('#layers-close').click();
  await page.locator('#scope-legend > summary').click();
  await expectScopeContrast(page);
  await expectScopePlacement(page);
  await page.screenshot({path:testInfo.outputPath(`scope-legend-${viewport.width}.png`)});
  await page.locator('#scope-legend > summary').press('Escape');
  await expect(page.locator('#scope-legend')).not.toHaveAttribute('open','');
  await page.evaluate(()=>{
    const view=(window as unknown as {scopeTestView:{selectNodeByID:(id:string,recenter:boolean)=>void}}).scopeTestView;
    view.selectNodeByID('visual-a',false);
  });
  await page.locator('.scope-inspector > summary').click();
  await expect(page.locator('.scope-inspector')).toContainText('MQTT self report');
  await expect(page.locator('.scope-inspector')).toContainText('repeat reports');
  await page.screenshot({path:testInfo.outputPath(`scope-inspector-${viewport.width}.png`)});
  await page.getByRole('button',{name:'Close node details',exact:true}).click();
  await page.evaluate(()=>{
    const view=(window as unknown as {scopeTestView:{map:{jumpTo:(camera:unknown)=>void}}}).scopeTestView;
    view.map.jumpTo({zoom:6});
  });
  await expect.poll(()=>page.evaluate(()=>{
    const view=(window as unknown as {scopeTestView:{map:{querySourceFeatures:(id:string)=>{properties:Record<string,unknown>}[]}}}).scopeTestView;
    const cluster=view.map.querySourceFeatures('node-clusters').find(feature=>feature.properties.point_count===3);
    return cluster ? [cluster.properties.scope0,cluster.properties.scopeOther] : null;
  })).toEqual([2,3]);
  await page.screenshot({path:testInfo.outputPath(`scope-map-${viewport.width}.png`)});
  expect(errors).toEqual([]);
});

async function expectScopeContrast(page: Page): Promise<void> {
  const ratios=await page.locator('#scope-legend button, .scope-legend-list p').evaluateAll(elements=>elements.map(element=>{
    const style=getComputedStyle(element);
    let surface: Element|null=element;
    while (surface && getComputedStyle(surface).backgroundColor==='rgba(0, 0, 0, 0)') surface=surface.parentElement;
    const background=surface ? getComputedStyle(surface).backgroundColor : 'rgb(0, 0, 0)';
    const luminance=(color:string):number=>{
      const channels=(color.match(/[\d.]+/g) ?? []).slice(0,3).map(Number).map(value=>{
        const c=value/255; return c<=.04045 ? c/12.92 : ((c+.055)/1.055)**2.4;
      });
      return channels.reduce((sum,c,i)=>sum+c*[.2126,.7152,.0722][i]!,0);
    };
    const values=[luminance(style.color),luminance(background)].sort((a,b)=>b-a);
    return (values[0]!+.05)/(values[1]!+.05);
  }));
  expect(ratios.length).toBeGreaterThan(0);
  for (const ratio of ratios) expect(ratio,'scope legend text remains readable on its actual theme surface').toBeGreaterThanOrEqual(4.5);
}

async function expectScopePlacement(page: Page): Promise<void> {
  const bounds=await page.locator('.scope-legend-list').boundingBox();
  const dock=await page.locator('#app .controls').boundingBox();
  const viewport=page.viewportSize()!;
  expect(bounds).not.toBeNull(); expect(dock).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0); expect(bounds!.y).toBeGreaterThanOrEqual(0);
  expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(viewport.width);
  expect(bounds!.y+bounds!.height).toBeLessThanOrEqual(viewport.height);
  const overlaps=bounds!.x<dock!.x+dock!.width && bounds!.x+bounds!.width>dock!.x
    && bounds!.y<dock!.y+dock!.height && bounds!.y+bounds!.height>dock!.y;
  expect(overlaps,'expanded scope legend stays clear of the dock').toBe(false);
}
