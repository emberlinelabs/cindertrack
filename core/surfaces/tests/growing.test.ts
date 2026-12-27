import assert from 'node:assert/strict';
import { test } from 'node:test';

import { closeTail, soFar } from '../growing.ts';
import { readDrawing } from '../read.ts';

const drawn = (drawing: unknown) => readDrawing(drawing).components;
const isHolder = ({ component }: { component: string }) => ['Column', 'Row', 'Grid', 'Tabs', 'Card'].includes(component);

test('JSON that is cut off anywhere is closed where it is whole', () => {
  assert.deepEqual([closeTail(''), closeTail('{"a": "x\\'), closeTail('{"a": [1, {"b"'), closeTail('{"a": "\\u00')], [undefined, { a: 'x' }, { a: [1, {}] }, { a: '' }]);
});

test('a piece is seen when it is whole, and from then on it is what it will be, where it will be', () => {
  const texts = [
    { title: 'Bench', data: { rows: [1, 2], ms: 3 }, drawing: ['# He"llo', { chart: '{/rows}', as: 'bar' }, { chrt: 1 }, { table: '{/rows}' }, { text: 'Now {/ms}', small: true }, { button: 'Go', main: true }] },
    { title: 'Bench', drawing: ['A', { title: 'Two', card: ['b', ['c', { row: ['d', 'e'] }]] }, { columns: 2, grid: ['f', { card: ['g'], title: 'Late' }] }, { tabs: { One: ['h', 'i'], Two: 'j' } }, { grid: { text: '{./x}' }, each: '/list' }, 'k'], data: { list: [{ x: 1 }] } },
  ];
  for (const given of texts) {
    const text = JSON.stringify(given);
    const last = new Map(drawn(given.drawing).map((one) => [one.id, one]));
    let most = 0;
    for (let end = 0; end <= text.length; end++) {
      const its = soFar(closeTail(text.slice(0, end)));
      if (!its) continue;
      const seen = drawn(its.drawing);
      assert.ok(seen.length >= most, `what was seen stays: ${text.slice(0, end)}`);
      most = seen.length;
      for (const one of seen) if (!isHolder(one)) assert.deepEqual(one, last.get(one.id), text.slice(0, end));
    }
    assert.ok(most > 5);
    // Whether the last piece is over is known by the next word, or by the call itself.
    const its = soFar({ ...given, actions: {} })!;
    assert.deepEqual([drawn(its.drawing), its.hasRest], [drawn(given.drawing), false]);
  }
});

test('what waits for its value holds back what stands under it', () => {
  const seen = (input: object) => { const its = soFar(input)!; return [its.drawing, its.hasRest]; };
  const drawing = ['a', { table: '{/rows}' }, 'b'];
  assert.deepEqual(seen({ drawing, sources: {} }), [['a'], true]);
  assert.deepEqual(seen({ drawing, data: { rows: [1] } }), [['a'], true], 'its rows are still coming');
  assert.deepEqual(seen({ drawing, data: { '/rows': [1] }, actions: {} }), [drawing, false]);
  assert.deepEqual(seen({ data: { rows: [1] } }), [[], true]);
  // How high a picture is nobody knows before its file was looked for.
  assert.deepEqual(seen({ drawing: ['a', { card: [{ picture: 'x.png' }, 'b'], title: 'T' }, 'c'], actions: {} }), [['a'], true]);
  assert.deepEqual(seen({ drawing: ['a', { column: { text: '{./x}' }, each: '/no' }], actions: {} }), [['a'], true]);
});

test('some write what they give as text, and that is no text to be shown', () => {
  assert.deepEqual(soFar({ drawing: '["One", {"text": "Tw' })!.drawing, ['One']);
  assert.deepEqual(soFar({ drawing: '{"components": [{"id": "ro' })!.drawing, []);
  assert.deepEqual(soFar({ page: '{"height": 300, "body": "<b>x' })!.page, { height: 300, body: '<b>x' });
});

test('of a page its height and its waiting lines count when they are whole, and no script does', () => {
  const page = (its: unknown) => { const { page, isEmpty } = soFar({ page: its })!; return [page, isEmpty]; };
  assert.deepEqual(page({ height: 30 }), [{ body: ' ' }, true]);
  assert.deepEqual(page({ height: 300, waiting: ['So'] }), [{ height: 300, body: ' ' }, true]);
  assert.deepEqual(page({ height: 300, waiting: ['Soon'], style: 'b{' }), [{ height: 300, waiting: ['Soon'], body: ' ' }, true]);
  assert.deepEqual(page({ style: 'b{}', body: '<b>Ha' }), [{ style: 'b{}', body: '<b>Ha' }, false]);
  assert.deepEqual(page({ body: '<b>Half</b><script>a(', script: 'go(' }), [{ body: '<b>Half</b>' }, false]);
  assert.deepEqual(page('<!doctype html><html><head><title>My page</title><style>b{}'), ['<!doctype html><html><head><title>My page</title><style>b{}', true]);
  assert.deepEqual(page('<style>b{}</style><script>x()</script><canvas>'), ['<style>b{}</style><canvas>', false]);
  assert.deepEqual(page(''), ['', true]);
});

test('nothing is seen of a change to one that stands there, nor before it is known what comes', () => {
  assert.deepEqual([soFar(undefined), soFar({ title: 'x' }), soFar({ file: 'a.html' }), soFar({ drawing: ['a'], surface: 's' })], [undefined, undefined, undefined, undefined]);
});
