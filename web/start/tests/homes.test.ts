import { expect, test } from 'vitest';
import type { ChatLine } from '../../../protocol/wire.ts';
import { heatOf, livingOf } from '../homes/living.ts';
import { layOutCinderTrack, REST_ALONG, strollOn, syncTrackRunners, type TrackRunner } from '../homes/track/drawing.ts';

const chat = (id: string, state: ChatLine['state'], since: number | null, more: Partial<ChatLine> = {}) => ({ id, state, since, background: [], ...more }) as ChatLine;

test('a home page burns for whoever works or waits, longest first, and rests with nobody', () => {
  const living = livingOf([chat('new', 'working', 3), chat('done', 'resting', 1), chat('old', 'working', 1), chat('lost', 'lost', 2)]);
  expect(living).toEqual([{ id: 'old', asks: false }, { id: 'new', asks: false }]);
  expect([heatOf([]), heatOf(living), heatOf([...living, { id: 'waits', asks: true }])]).toEqual(['rests', 'works', 'asks']);
});

test('one that left a command running goes on burning between its turns; a helper that waits for its turn does not burn yet', () => {
  const background: ChatLine['background'] = [{ id: 'b', kind: 'command', title: 'npm test', since: 2, canStop: true }];
  const helper = (state: 'waiting' | 'running') => ({ state }) as ChatLine['helper'] & {};
  expect(livingOf([chat('young', 'working', 3), chat('left', 'resting', null, { background }), chat('queued', 'resting', 1, { helper: helper('waiting') }), chat('for its parent', 'asking', 4, { helper: helper('running') })]))
    .toEqual([{ id: 'left', asks: false }, { id: 'young', asks: false }, { id: 'for its parent', asks: false }]);
});

test('with more at work than the track holds, whoever is on it stays where they are when the order changes', () => {
  const runners = new Map<string, TrackRunner>();
  const all = Array.from({ length: 12 }, (_, at) => ({ id: `c${at}`, asks: false }));
  syncTrackRunners(runners, all);
  const before = structuredClone([...runners]);
  expect(before).toHaveLength(9);
  syncTrackRunners(runners, all.toReversed());
  expect([...runners]).toEqual(before);
});

test.each(['ground', 'bend'] as const)('with nobody at work the ember strolls round the whole track, and stands on a page that rests: %s', (view) => {
  const layout = layOutCinderTrack(view, { width: 1100, height: 900, greeting: [{ left: 300, top: 250, bottom: 330 }], boxTop: 400, isCentred: true })!;
  expect(strollOn(0.5, layout, Infinity, 0)).toBe(0.5);
  let [along, seconds, dark, rounds] = [REST_ALONG, 0, 0, 0];
  for (; rounds === 0 && seconds < 600; seconds += 0.1) {
    const next = strollOn(along, layout, 0.1, 1);
    if (next < along) rounds += 1;
    if (layout.pointAt(along, 0).x >= layout.bounds.left + layout.bounds.width) dark += 0.1;
    along = next;
  }
  expect(rounds).toBe(1);
  expect(dark, 'seconds out of sight').toBeLessThan(5);
});
