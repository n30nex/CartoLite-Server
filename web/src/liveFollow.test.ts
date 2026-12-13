import { IGNORE_LIMIT, parseIgnored } from './followIgnore';
import { describe, expect, it } from 'vitest';
import { FOLLOW_DWELL_MS, FollowQueue, followSummary, followsScope } from './liveFollow';
import type { PacketView } from './types';

const packet = (id: string): PacketView => ({
  id, seq: 1, at: 1000, payloadType: 'Advert', mode: 'observer',
  observer: { id, label: `Node ${id}`, lng: -80, lat: 44 },
});

describe('Live Follow pacing', () => {
  it('holds the countdown without replaying a packet and resumes the remaining dwell', () => {
    const queue = new FollowQueue(); queue.offer(packet('a'), 1, 1000); queue.take(1000);
    queue.setHeld(true, 4000); expect(queue.remaining(20_000)).toBe(7);
    queue.offer(packet('b'), 1, 20_000); expect(queue.take(20_000)).toBeUndefined();
    queue.setHeld(false, 20_000); expect(queue.remaining(20_000)).toBe(7);
    expect(queue.take(27_000)?.id).toBe('b');
    queue.next(); expect(queue.take(27_001)).toBeUndefined();
  });
  it('locks an area and handles bounds that cross the date line', () => {
    const p = packet('a'); expect(followsScope(p, { kind:'node',id:'b' })).toBe(false);
    expect(followsScope(p, { kind:'area',bounds:[-81,43,-79,45] })).toBe(true);
    expect(followsScope(p, { kind:'area',bounds:[170,43,-170,45] })).toBe(false);
    if(p.mode==='observer')p.observer.lng=179;
    expect(followsScope(p, { kind:'area',bounds:[170,43,-170,45] })).toBe(true);
  });
  it('holds a card for ten seconds even when the camera did not move', () => {
    const queue = new FollowQueue();
    queue.offer(packet('a'), 1, 1000);
    expect(queue.take(1000)?.id).toBe('a');
    queue.offer(packet('b'), 1, 2000);
    expect(queue.remaining(2000)).toBe(9);
    expect(queue.take(1000 + FOLLOW_DWELL_MS - 1)).toBeUndefined();
    expect(queue.take(1000 + FOLLOW_DWELL_MS)?.id).toBe('b');
  });

  it('prefers nearby activity and drops stale or paused queues', () => {
    const queue = new FollowQueue();
    queue.offer(packet('near'), 2, 1000);
    queue.offer(packet('far'), 0, 2000);
    expect(queue.take(2000)?.id).toBe('near');
    queue.offer(packet('stale'), 0, 3000);
    expect(queue.take(30_000)).toBeUndefined();
    queue.offer(packet('paused'), 0, 30_000);
    queue.clear();
    expect(queue.take(31_000)).toBeUndefined();
    expect(queue.remaining(31_000)).toBe(0);
  });

  it('describes an observer without inventing a radio route or exposing packet identifiers', () => {
    const summary = followSummary(packet('private-internal-id'));
    expect(summary.detail).toBe('Advert · heard here');
    expect(Object.keys(summary)).toEqual(['title', 'detail']);
  });

  it('does not describe disconnected confirmed segments as one continuous route', () => {
    const point = (id: string) => ({ id, label: id.toUpperCase(), lng: -80, lat: 44 });
    const summary = followSummary({ id: 'fragmented', seq: 1, at: 1000, payloadType: 'Text', mode: 'route', segments: [
      { routeId: 'ab', from: point('a'), to: point('b') },
      { routeId: 'cd', from: point('c'), to: point('d') },
    ] });
    expect(summary.title).toBe('A · 2 observed links');
    expect(summary.detail).toBe('Text · 2 confirmed hops');
  });
});

describe('Follow exclusions', () => {
  it('rejects an observer and relay before either can displace an eligible subject', () => {
    const queue = new FollowQueue();
    const point = (id: string) => ({ id, label: 'Shared name', lat: 40, lng: 10 });
    queue.setIgnored(new Set(['busy']));
    queue.offer(packet('nearby'), 0, 0);
    queue.offer(packet('busy'), 2, 1);
    queue.offer({ ...packet('route'), mode: 'route', segments: [
      { routeId: 'ab', from: point('a'), to: point('busy') },
      { routeId: 'bc', from: point('busy'), to: point('c') },
    ] }, 3, 2);
    expect(queue.take(3)?.id).toBe('nearby');
    queue.clear();
    expect(queue.accepts(packet('busy'))).toBe(false);
    queue.setIgnored(new Set());
    expect(queue.take(4)).toBeUndefined();
    expect(queue.accepts(packet('busy'))).toBe(true);
  });

  it('drops the active and queued subject immediately, respecting manual hold', () => {
    const queue = new FollowQueue();
    queue.offer(packet('a'), 1, 5);
    const current = queue.take(6);
    queue.offer(packet('b'), 2, 7);
    queue.setHeld(true, 8);
    expect(queue.setIgnored(new Set(['a', 'b']), current)).toBe(true);
    expect(queue.remaining(9)).toBe(0);
    queue.offer(packet('c'), 1, 10);
    expect(queue.take(11)).toBeUndefined();
    queue.setHeld(false, 12);
    expect(queue.take(13)?.id).toBe('c');
  });

  it('bounds saved IDs and rejects malformed values', () => {
    expect(parseIgnored('{')).toEqual(new Set());
    expect(parseIgnored('[1,null,"","a","a",{}]')).toEqual(new Set(['a']));
    expect(parseIgnored(JSON.stringify(Array.from({length: 500}, (_, i) => String(i)))).size).toBe(IGNORE_LIMIT);
  });
});
