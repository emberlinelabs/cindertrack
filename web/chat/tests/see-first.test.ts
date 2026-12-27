import { beforeEach, expect, test, vi } from 'vitest';
import type { Ask } from '../../../protocol/events.ts';
import { sawPictures, seeFirst, seenPictures, whereOf } from '../see-first.ts';

const picture = (path: string, more = {}) => ({ name: path, mime: 'image/png', path, bytes: 10, ...more });
const ask: Ask = {
  kind: 'question',
  pictures: [picture('all.png', { caption: 'All three' }), picture('a.png', { caption: 'Track' })],
  questions: [{
    id: 'q', text: 'Which one?', many: false, free: true,
    options: [{ id: 'a', label: 'A', picture: picture('a.png') }, { id: 'b', label: 'B', picture: picture('b.png') }, { id: 'c', label: 'C' }],
  }],
};
const none = new Set<string>();
const paths = (pictures: { path: string }[]) => pictures.map(({ path }) => path);

beforeEach(() => sessionStorage.clear());

test('every picture once, in order, and with the option it belongs to', () => {
  const { pictures, opens, missing } = seeFirst(ask, none);
  expect(pictures).toEqual([
    picture('all.png', { caption: 'All three' }),
    picture('a.png', { caption: 'Track', option: { questionId: 'q', optionId: 'a' } }),
    picture('b.png', { caption: 'B', option: { questionId: 'q', optionId: 'b' } }),
  ]);
  expect(opens).toEqual(pictures);
  expect(missing).toEqual([]);
});

test('of two options with the same picture the first has it, with its own words', () => {
  const same: Ask = { kind: 'question', questions: [{ id: 'q', text: 'Which?', many: false, free: true, options: [{ id: 'a', label: 'A', picture: picture('x.png') }, { id: 'b', label: 'B', picture: picture('x.png') }] }] };
  expect(seeFirst(same, none).pictures).toEqual([picture('x.png', { caption: 'A', option: { questionId: 'q', optionId: 'a' } })]);
});

test('only what was not seen opens by itself; a picture that came later does', () => {
  sawPictures('c/1', ['all.png', 'a.png']);
  expect(paths(seeFirst(ask, seenPictures('c/1')).opens)).toEqual(['b.png']);
  sawPictures('c/1', ['b.png']);
  expect(seeFirst(ask, seenPictures('c/1')).opens).toEqual([]);
  expect(seeFirst(ask, seenPictures('c/1')).pictures).toHaveLength(3);
  // Another question with the same picture asks to be looked at again.
  expect(seeFirst(ask, seenPictures('c/2')).opens).toHaveLength(3);
});

test('what cannot be shown is named and never opens', () => {
  const plan: Ask = { kind: 'plan', text: 'x', pictures: [picture('ok.png'), picture('empty.png', { bytes: 0 }), picture('notes.pdf', { mime: 'application/pdf' }), picture('gone.png')] };
  const { opens, missing } = seeFirst(plan, none, new Set(['gone.png']));
  expect(paths(opens)).toEqual(['ok.png']);
  expect(paths(missing)).toEqual(['empty.png', 'notes.pdf', 'gone.png']);
});

test('the question of a goal, a permission and a question without pictures', () => {
  expect(paths(seeFirst({ id: 'q', text: 'Good?', options: ['Yes'], pictures: [picture('g.png')] }, none).opens)).toEqual(['g.png']);
  expect(seeFirst({ kind: 'permission', act: { kind: 'read', path: 'x' }, fields: [], choices: [] }, none)).toEqual({ pictures: [], opens: [], missing: [] });
  expect(seeFirst({ id: 'q', text: 'Good?', options: [] }, none).pictures).toEqual([]);
});

test('a storage that is full or holds nonsense only shows a picture once more', () => {
  sessionStorage.setItem('cindertrack.seen.c/1', '{');
  expect(seenPictures('c/1').size).toBe(0);
  const setItem = vi.fn(() => {
    throw new Error('full');
  });
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem });
  sawPictures('c/1', ['a.png']);
  expect(setItem).toHaveBeenCalled();
  expect(seenPictures('c/1').size).toBe(0);
  vi.unstubAllGlobals();
});

test('those the core could not find are named each by itself, as the agent wrote them', () => {
  const lost = [picture('', { name: 'shots/a.png', bytes: 0 }), picture('', { name: 'shots/b.png', bytes: 0 }), picture('https://example.org/c.png', { name: 'c.png', bytes: 0 })];
  const { opens, missing } = seeFirst({ ...ask, pictures: [picture('all.png'), ...lost], questions: [] }, none);
  expect(missing.map(whereOf)).toEqual(['shots/a.png', 'shots/b.png', 'https://example.org/c.png']);
  expect(paths(opens)).toEqual(['all.png']);
});
