import { describe, expect, it } from 'vitest';
import { routeDuration, routeMotion, segmentTravelWeights } from '../packetAnimator';
import type { RouteSegmentView } from '../types';
import { graphAccentQuality, graphPacketScale, graphPulses } from './graphMotion';

const node = (id: string, lng: number) => ({ id, lng, lat: 20, label: id });
const a = node('a', -2), b = node('b', 0), c = node('c', 1), d = node('d', 2);
const first = { routeId: 'one', from: a, to: b };

describe('Netgraph packet accents', () => {
  it('aligns a single relay with the original geographic handoff and never repeats it on arrival', () => {
    const segments = [first, { routeId: 'two', from: b, to: c }];
    const weights = segmentTravelWeights(segments);
    const duration = routeDuration(segments);
    const cues = graphPulses(segments, weights, duration);
    expect(cues.map(p => [p.nodeID, p.kind])).toEqual([['a', 'source'], ['b', 'relay'], ['c', 'arrival']]);
    expect(cues[0]!.start).toBe(0);
    const relay = cues[1]!.start;
    expect(relay).toBeGreaterThan(duration / 2);
    expect(routeMotion(weights, relay - 1, duration).segmentIndex).toBe(0);
    expect(routeMotion(weights, relay + 1, duration).segmentIndex).toBe(1);
    expect(cues[2]!.start).toBe(duration);
    expect(graphPulses([first], [1], duration).map(p => p.kind)).toEqual(['source', 'arrival']);
  });

  it('lights the two confirmed sections separately rather than claiming a relay across a gap', () => {
    const segments: RouteSegmentView[] = [first, { routeId: 'two', from: c, to: d }];
    const cues = graphPulses(segments, [.75, .25], 2000);
    expect(cues.map(p => [p.nodeID, p.kind, p.start])).toEqual([
      ['a', 'source', 0], ['b', 'arrival', 1500], ['c', 'source', 1500], ['d', 'arrival', 2000],
    ]);
    expect(graphPulses([], [], 0)).toEqual([]);
  });

  it('caps perspective and reduces decoration first in compact or crowded views', () => {
    expect([undefined, .15, .8, 2].map(graphPacketScale)).toEqual([1, .65, .8, 1.35]);
    expect(graphAccentQuality('full', false, 3)).toBe('full');
    expect(graphAccentQuality('full', true, 3)).toBe('balanced');
    expect(graphAccentQuality('full', false, 25)).toBe('balanced');
    expect(graphAccentQuality('balanced', false, 64)).toBe('low');
    expect(graphAccentQuality('low', true, 1)).toBe('low');
  });
});
