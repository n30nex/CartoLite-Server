import { visualFixture } from './visualFixtures';
import { expect, test } from '@playwright/test';
import type { NodeV2 } from '../src/types';

test('@terrain changing just lastSeen updates search but skips marker uploads within the same age band', async ({ page }) => {
  const { nodes } = await visualFixture(page, 10, true);
  const original = nodes[0]!;
  await page.addInitScript(() => {
    window.addEventListener('cartolite-map-ready', event => {
      const view = (event as CustomEvent).detail.view;
      Object.assign(window, { countUpdates() {
        const source = view.map.getSource('nodes');
        const original = source.updateData.bind(source);
        let uploads = 0;
        source.updateData = (...args: unknown[]) => { uploads++; return original(...args); };
        return () => ({ uploads, seen: view.findNodes('Visual Alpha')[0]?.node.lastSeen });
      } });
    });
  });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-fixture-stream', 'ready');
  await expect(page.locator('#map')).toHaveAttribute('data-render-state', 'idle', { timeout: 20_000 });
  await page.evaluate(() => {
    const w = window as unknown as { countUpdates(): () => unknown; sample(): unknown };
    w.sample = w.countUpdates();
  });
  const sample = () => page.evaluate(() => (window as unknown as { sample(): unknown }).sample());
  const send = (seq: number, node: NodeV2) => page.evaluate(detail => {
    window.dispatchEvent(new CustomEvent('visual-node', { detail }));
  }, { seq, node });
  const seen = original.lastSeen + 100;
  await send(1, { ...original, lastSeen: seen });
  await expect.poll(sample).toEqual({ uploads: 0, seen });
  await send(2, { ...original, lastSeen: seen + 1, lat: original.lat + 0.01 });
  await expect.poll(sample).toEqual({ uploads: 1, seen: seen + 1 });
  await send(3, { ...original, lastSeen: seen + 2, lat: original.lat + 0.01, label: 'Visual Alpha renamed' });
  await expect.poll(sample).toEqual({ uploads: 2, seen: seen + 2 });
});

test('@terrain hidden clusters sleep and unrelated stations leave the selected links intact', async ({ page }) => {
  const state = await visualFixture(page, 10, true);
  await page.addInitScript(() => window.addEventListener('cartolite-map-ready', event => {
    (window as any).markerView = (event as CustomEvent).detail.view;
  }));
  await page.goto('/');
  await expect(page.locator('#map')).toHaveAttribute('data-render-state', 'idle', { timeout: 20_000 });
  await expect(page.locator('html')).toHaveAttribute('data-fixture-stream', 'ready');
  const counts = await page.evaluate(([near, far]) => {
    const view = (window as any).markerView;
    view.setClustersVisible(true);
    view.setClustersVisible(false);
    view.selectNodeByID('visual-a', false);
    const counts = { clusterUpdates: 0, focusUpdates: 0, latest: '' };
    const clusters = view.map.getSource('node-clusters');
    const focus = view.map.getSource('route-focus');
    const update = clusters.updateData.bind(clusters);
    const populate = clusters.setData.bind(clusters);
    const links = focus.setData.bind(focus);
    clusters.updateData = (value: unknown) => { counts.clusterUpdates++; return update(value); };
    clusters.setData = (value: any) => {
      counts.latest = value.features.find((node: any) => node.id === far!.id)?.properties.label;
      return populate(value);
    };
    focus.setData = (value: unknown) => { counts.focusUpdates++; return links(value); };
    const send = (seq: number, node: NodeV2) => window.dispatchEvent(new CustomEvent('visual-node', { detail: { seq, node } }));
    send(1, { ...far!, label: 'Changed outside selection' });
    const unrelated = { ...counts };
    send(2, { ...near!, lat: near!.lat + .001 });
    view.setClustersVisible(true);
    return { unrelated, counts };
  }, [state.nodes[1]!, state.nodes[2]!]);
  expect(counts.unrelated).toEqual({ clusterUpdates: 0, focusUpdates: 0, latest: '' });
  expect(counts.counts).toEqual({ clusterUpdates: 0, focusUpdates: 1, latest: 'Changed outside selection' });
});
