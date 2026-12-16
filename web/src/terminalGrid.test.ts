import { describe, expect, it, vi } from 'vitest';
import { characterCells, terminalFrameSampler, terminalGridGeometry, terminalInk, terminalPreferences, TERMINAL_DEFAULTS } from './terminalGrid';

describe('Terminal presentation', () => {
  it('aligns the last packet cell with the sampled map even on fractional glyph boundaries', () => {
    const grid = terminalGridGeometry(391, 851, 8.25, 13.8);
    expect([grid.columns, grid.rows]).toEqual([48, 62]);
    expect(grid.cw * grid.columns).toBeCloseTo(391);
    expect(grid.ch * grid.rows).toBeCloseTo(851);
    expect(terminalGridGeometry(0, 0, 8, 12)).toEqual({ columns: 1, rows: 1, cw: 0, ch: 0 });
  });

  it('coalesces packet readbacks and paints the last camera frame without reviving cleared traffic', () => {
    vi.useFakeTimers();
    try {
      const paint = vi.fn();
      const sampler = terminalFrameSampler<string>(paint);
      sampler.sample('first');
      vi.advanceTimersByTime(15);
      sampler.sample('panning');
      vi.advanceTimersByTime(15);
      sampler.sample('settled');
      expect(paint.mock.calls).toEqual([['first']]);
      vi.advanceTimersByTime(10);
      expect(paint.mock.calls).toEqual([['first'], ['settled']]);
      sampler.sample('residue');
      sampler.sample('cleared', true);
      sampler.sample('pending');
      sampler.reset();
      vi.advanceTimersByTime(100);
      expect(paint.mock.calls).toEqual([['first'], ['settled'], ['cleared']]);
      sampler.sample('resumed');
      expect(paint).toHaveBeenLastCalledWith('resumed');
    } finally {
      vi.useRealTimers();
    }
  });

  it('validates saved settings without reading or overwriting other appearance preferences', () => {
    for (const raw of [null, 'null', '{bad', '[]', '{"size":-20,"palette":"ultraviolet","glyphs":"html"}']) expect(terminalPreferences(raw)).toEqual(TERMINAL_DEFAULTS);
    expect(terminalPreferences('{"palette":"amber","glyphs":"ascii","size":16}')).toEqual({ palette:'amber', glyphs:'ascii', size:16 });
  });
  it('keeps transparent cells empty and encodes all eight Braille positions', () => {
    const data = new Uint8ClampedArray(2 * 4 * 4);
    expect(characterCells({data,width:2,height:4}, false).glyphs).toEqual([' ']);
    for (let i=0;i<8;i++) data.set([120,207,255,255],i*4);
    expect(characterCells({data,width:2,height:4}, false).glyphs).toEqual(['⣿']);
    expect(characterCells({data,width:2,height:4}, true).glyphs).toEqual(['#']);
    data.fill(0); data.set([255,255,255,255],7*4);
    expect(characterCells({data,width:2,height:4}, false).glyphs).toEqual(['⢀']);
  });
  it('reuses only compatible packet grids and clears stale highlights even after a fully transparent frame', () => {
    const data = new Uint8ClampedArray(4 * 8 * 4);
    const frame = { data, width: 4, height: 8 };
    const palette = { 2: '#ffffff', 5: '#ffff00' };
    data.set([255,255,255,255]);
    data.set([255,255,0,255],data.length-4);
    const first = characterCells(frame, false, palette);
    expect(first.lit).toEqual([0,3]);
    expect(first.hot[0]).toBe('⠁');
    expect(first.colors[3]).toBe(5);
    data.fill(0);
    const cleared = characterCells(frame, false, palette, first);
    expect(cleared).toBe(first);
    expect(cleared.lit).toEqual([]);
    expect(cleared.hot).toEqual([' ',' ',' ',' ']);
    expect(cleared.glyphs).toEqual(cleared.hot);
    expect([...cleared.energy,...cleared.colors].every(x => x === 0)).toBe(true);
    data.set([255,255,0,255], 8);
    const next = characterCells(frame, true, palette, cleared);
    expect(next.glyphs).toEqual([' ','*',' ',' ']);
    expect(next.lit).toEqual([1]);
    expect(characterCells(frame, true, { 7: '#ffff00' }, next).colors[1]).toBe(7);
    expect(characterCells({ ...frame, width: 8, height: 4 }, true, palette, next)).not.toBe(next);
  });
  it('keeps packet categories coloured even when their light is faint', () => {
    expect(terminalInk(3,6,9)).toBe(0); expect(terminalInk(8,20,90)).toBe(7);
    expect([terminalInk(77,231,196),terminalInk(255,209,90),terminalInk(255,117,181),terminalInk(120,207,255),terminalInk(167,139,250)]).toEqual([4,5,6,7,8]);
    expect([terminalInk(19,57,49),terminalInk(64,52,22),terminalInk(64,29,45),terminalInk(30,52,64),terminalInk(42,35,63)]).toEqual([4,5,6,7,8]);
    expect(terminalInk(255,255,255,0)).toBe(0);
  });
  it('keeps bright packet cores separate from faint trails in the same cell', () => {
    const data = new Uint8ClampedArray(2*4*4);
    for(let i=0;i<8;i++) data.set([40,50,60,255],i*4);
    data.set([255,117,181,255],0);
    const cell=characterCells({data,width:2,height:4},false);
    expect(cell.glyphs).toEqual(['⠁']); expect([...cell.colors]).toEqual([6]);
  });
  it('keeps a white-hot core and its coloured trail, with the original fade', () => {
    const data=new Uint8ClampedArray(32);
    for(let i=0;i<8;i++) data.set([77,231,196,180],i*4);
    data.set([255,255,255,255],28);
    const bright=characterCells({data,width:2,height:4},false);
    expect(bright.glyphs).toEqual(['⣿']); expect(bright.hot).toEqual(['⢀']);
    expect([...bright.colors]).toEqual([4]); expect([...bright.energy]).toEqual([255]);
    for(let i=3;i<32;i+=4) data[i]=Math.round(data[i]!*0.4);
    const faded=characterCells({data,width:2,height:4},false);
    expect(faded.glyphs).toEqual(bright.glyphs); expect(faded.colors).toEqual(bright.colors);
    expect(faded.energy[0]).toBeGreaterThan(0); expect(faded.energy[0]).toBeLessThan(bright.energy[0]!);
  });
});
