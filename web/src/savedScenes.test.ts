import { describe, expect, it } from 'vitest';
import { loadScenes, mountScenes } from './savedScenes';
import { favourites, toggleFavourite } from './favourites';

describe('personal map controls', () => {
  it('discards invalid cameras, names and non-boolean layers', () => {
    const valid = { center: [179, 35], zoom: 7, name: 'Harbour', bearing: -45, pitch: 51, routeWindow: '1h', layers: { routes: false } };
    const values = [null, {}, { ...valid, center: [-190, 89] }, { ...valid, name: [] },
      { ...valid, layers: { routes: 'yes' } }, { ...valid, routeWindow: 'unknown' }, valid];
    expect(loadScenes({ getItem: () => JSON.stringify(values) })).toEqual([valid]);
    expect(loadScenes({ getItem: () => { throw Error(); } })).toEqual([]);
  });
  it('stores only bounded public IDs and toggles a saved favourite', () => {
    localStorage.clear();
    expect(toggleFavourite('one')).toBe('saved');
    expect(favourites().has('one')).toBe(true);
    expect(toggleFavourite('one')).toBe('removed');
    expect(toggleFavourite('x'.repeat(129))).toBe('limit');
    for (let i = 0; i < 64; i++) toggleFavourite(String(i));
    expect(toggleFavourite('extra')).toBe('limit');
    expect(favourites().size).toBe(64);
    localStorage.clear();
  });
  it('recalls saved views by name and removes them without injecting markup', () => {
    const root = document.createElement('div');
    document.body.append(root);
    const camera = { center: [-80, 42] as [number, number], zoom: 7, bearing: 45, pitch: 50, routeWindow: '15m' as const, layers: { roads: true } };
    const name = '<b>Coast</b>';
    let recalled: unknown;
    mountScenes(root, () => camera, view => { recalled = view; });
    root.querySelector('input')!.value = name;
    root.querySelector('button')!.click();
    expect(root.querySelector('b')).toBeNull();
    root.querySelector<HTMLButtonElement>('section button')!.click();
    expect(recalled).toEqual({ ...camera, name });
    root.querySelector<HTMLButtonElement>('section button:last-child')!.click();
    expect(loadScenes(localStorage)).toEqual([]);
    root.remove();
  });
});
