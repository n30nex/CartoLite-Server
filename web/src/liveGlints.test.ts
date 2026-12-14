import { beforeEach, expect, it, vi } from 'vitest';
import { GPUEffects } from './gpuEffects';
import { drawGroundRipple, drawPacketCore, drawTrailGlints } from './liveGlints';

const settings = vi.hoisted(() => ({ motion: 'full', quality: 'auto', strength: 1, packetSize: 1 }));
vi.mock('./displayPreferences', () => ({
  displayPreferences: () => settings,
  effectStrength: () => settings.strength,
  displayColor: (color: string) => color,
  canvasColorWithAlpha: (color: string) => color,
  scenePalette: () => ({ core: '#efffff' }),
}));

const path = [{ x: 0, y: 0 }, { x: 35, y: 0 }, { x: 35, y: 30 }];
const color = '#4de7c4';
const canvas = {
  moveTo: vi.fn(), lineTo: vi.fn(), beginPath: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
  rect: vi.fn(), closePath: vi.fn(), save: vi.fn(), restore: vi.fn(), transform: vi.fn(), arc: vi.fn(),
} as unknown as CanvasRenderingContext2D;
beforeEach(() => {
  Object.assign(settings, { motion: 'full', quality: 'auto', strength: 1 });
  vi.clearAllMocks();
});

it('follows terrain bends, advances towards the packet, and cuts decorations at a date-line break', () => {
  const batch = new GPUEffects();
  const glints = vi.spyOn(batch, 'glint').mockReturnValue(true);
  drawTrailGlints(canvas, batch, path, color, 400, 'full');
  const lead = glints.mock.calls[0]!;
  expect(lead[0]).toBe(35);
  expect(lead.slice(2, 4)).toEqual([0, 1]);
  expect(glints.mock.calls.some(([x,, dx, dy]) => x < 35 && dx === 1 && dy === 0)).toBe(true);
  expect(glints.mock.calls.length).toBeLessThanOrEqual(6);
  glints.mockClear();
  drawTrailGlints(canvas, batch, path, color, 460, 'full');
  expect(glints.mock.calls[0]![1]).toBeGreaterThan(lead[1]);
  glints.mockClear();
  drawTrailGlints(canvas, batch, [...path, { x: 900, y: 5, breakBefore: true }, { x: 905, y: 5 }], color, 400, 'full');
  expect(glints).not.toHaveBeenCalled();
  expect(canvas.fill).not.toHaveBeenCalled();
});

it('uses the same trail coordinates after graphics loss and suppresses decorative work under load', () => {
  const batch = new GPUEffects();
  const glints = vi.spyOn(batch, 'glint');
  drawTrailGlints(canvas, batch, path, color, 400, 'balanced');
  expect(canvas.fill).toHaveBeenCalledTimes(2);
  const [x,y,dx,dy,half] = glints.mock.calls[0]!;
  expect(canvas.moveTo).toHaveBeenCalledWith(x - dx * half, y - dy * half);
  glints.mockClear();
  drawTrailGlints(canvas, batch, path, color, 400, 'low');
  settings.quality = 'economy';
  drawTrailGlints(canvas, batch, path, color, 400, 'full');
  settings.quality = 'high';
  settings.motion = 'reduced';
  drawTrailGlints(canvas, batch, path, color, 400, 'full');
  settings.motion = 'full';
  settings.strength = 0;
  drawTrailGlints(canvas, batch, path, color, 400, 'full');
  expect(glints).not.toHaveBeenCalled();
  settings.strength = .35;
  drawTrailGlints(canvas, batch, path, color, 400, 'full');
  expect(glints).toHaveBeenCalledTimes(1);
});

it('keeps the primary and delayed echo on the ground with matching GPU and Canvas radii', () => {
  const batch = new GPUEffects();
  const discs = vi.spyOn(batch, 'disc');
  const point = { x: 70, y: 80, ground: [.8, -.1, .2, .5] as const };
  drawGroundRipple(canvas, batch, point, color, .5, 1, 16, true);
  expect(discs).toHaveBeenCalledTimes(2);
  expect(canvas.transform).toHaveBeenCalledTimes(2);
  expect(canvas.transform).toHaveBeenCalledWith(...point.ground, 70, 80);
  expect(discs.mock.calls[0]![1] * .84).toBeCloseTo(16);
  expect(canvas.arc).toHaveBeenCalledWith(0, 0, 16, 0, 2 * Math.PI);
  expect(discs.mock.calls[1]![1]).toBeLessThan(discs.mock.calls[0]![1]);
  for (const call of discs.mock.calls) expect(call.slice(-2)).toEqual([2, true]);
  discs.mockClear().mockReturnValue(true);
  settings.strength = .35;
  drawGroundRipple(canvas, batch, point, color, .5, 1, 16, true);
  expect(discs).toHaveBeenCalledTimes(1);
  expect(canvas.stroke).toHaveBeenCalledTimes(2);
  settings.motion = 'reduced';
  drawGroundRipple(canvas, batch, point, color, .5, 1, 16, true);
  expect(discs).toHaveBeenCalledTimes(1);
});

it('preserves the diamond, square and circular packet cores on a low-power canvas', () => {
  settings.quality = 'economy';
  const point = { x: 10, y: 20 };
  drawPacketCore(canvas, point, 3, color, 'orbit');
  expect(canvas.moveTo).toHaveBeenCalledWith(10, 17);
  expect(canvas.closePath).toHaveBeenCalledTimes(1);
  drawPacketCore(canvas, point, 3, color, 'tick');
  expect(canvas.rect).toHaveBeenCalledWith(7, 17, 6, 6);
  drawPacketCore(canvas, point, 3, color, 'ripple');
  expect(canvas.arc).toHaveBeenCalledWith(10, 20, 3, 0, 2 * Math.PI);
});
