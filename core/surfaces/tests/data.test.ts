import assert from 'node:assert/strict';
import { test } from 'node:test';

import { until } from '../../tests/house.ts';
import { put as putAt } from '../pointers.ts';
import { thin } from '../thin.ts';
import { world } from './help.ts';

test('set by path changes nothing else', async (t) => {
  const { put, set, look } = world(t);
  const { id } = await put({ title: 'x', drawing: 'x', data: { rows: [{ n: 1 }, { n: 2 }], keep: { a: [1] } } });
  const screen = look(id);
  await until(() => screen.frames.length === 1);
  await set(id, { '/rows/1/n': 5, '/rows/-': { n: 6 }, new: null });
  await until(() => screen.frames.length === 2);
  assert.deepEqual(screen.data, { rows: [{ n: 1 }, { n: 5 }, { n: 6 }], keep: { a: [1] } });
  assert.deepEqual(screen.frames[1]!.set, { '/rows/1/n': 5, '/rows/2': { n: 6 } }, 'only what is different goes over the line');
  await set(id, { '/rows/0': null, '/keep/a': null });
  await until(() => screen.frames.length === 3);
  assert.deepEqual(screen.data, { rows: [{ n: 5 }, { n: 6 }], keep: {} });

  await assert.rejects(set(id, { '/keep/b': 1, '/rows/9/n': 1 }), /list of 2/);
  assert.deepEqual(putAt({ a: 1 }, '/constructor/x', 1).data, { a: 1, constructor: { x: 1 } });
  for (const path of ['', '/', '/a//b', '/__proto__/x']) assert.throws(() => putAt({}, path, 1), /no path into the data/, path);
  assert.equal(({} as any).x, undefined);
  const again = look(id);
  await until(() => again.frames.length === 1);
  assert.deepEqual(again.data.keep, {}, 'of a set that is refused nothing stands');
});

test('100 changes a second reach the screen as at most 20', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const { put, set, look } = world(t);
  const { id } = await put({ title: 'x', drawing: 'x', data: { list: [] } });
  const screen = look(id);
  t.mock.timers.tick(1000);
  const before = screen.frames.length;
  for (let n = 1; n <= 100; n++) {
    await set(id, { n, '/list/-': n });
    t.mock.timers.tick(10);
  }
  t.mock.timers.tick(50);
  const frames = screen.frames.length - before;
  assert.ok(frames >= 10 && frames <= 21, `${frames} frames`);
  assert.deepEqual([screen.data.n, screen.data.list.length], [100, 100], 'and none is lost');
});

test('a chart of 100,000 points is thinned by the core, not by the agent', async (t) => {
  const { put, set, look } = world(t);
  const points = Array.from({ length: 100_000 }, (_, at) => ({ at, ms: at === 77_777 ? 9999 : at === 33_333 ? -50 : at % 100 }));
  const { id } = await put({ title: 'x', drawing: { chart: '{/ms}', x: 'at' }, data: { ms: points } });
  const screen = look(id);
  await until(() => screen.frames.length === 1);
  const shown: typeof points = screen.data.ms;
  assert.ok(shown.length <= 5000 && shown.length > 4000, `${shown.length}`);
  assert.deepEqual([Math.max(...shown.map(({ ms }) => ms)), Math.min(...shown.map(({ ms }) => ms))], [9999, -50], 'peaks stay');
  assert.deepEqual([shown[0], shown.at(-1)], [points[0], points.at(-1)]);
  assert.ok(shown.every(({ at }, index) => index === 0 || at > shown[index - 1]!.at), 'in their order');

  await set(id, { '/ms/-': { at: 100_000, ms: 1 } });
  await until(() => screen.frames.length === 2);
  assert.deepEqual([Object.keys(screen.frames[1]!.set!), screen.data.ms.at(-1).at], [['/ms'], 100_000]);
  await set(id, { ms: points.slice(0, 10) });
  await until(() => screen.frames.length === 3);
  assert.equal(screen.data.ms.length, 10);

  const table = await put({ title: 'x', drawing: [{ chart: '{/ms}' }, { table: '{/ms}' }], data: { ms: points.slice(0, 10_000) } });
  const other = look(table.id);
  await until(() => other.frames.length === 1);
  assert.equal(other.data.ms.length, 10_000, 'a table loses no row');
});

test('a list that grows over the most a chart gets is told whole at that moment, and again when it shrinks', async (t) => {
  const { put, set, look } = world(t);
  const { id } = await put({ title: 'x', drawing: { chart: '{/ms}' }, data: { ms: Array.from({ length: 5000 }, (_, n) => n) } });
  const screen = look(id);
  await until(() => screen.frames.length === 1);
  assert.equal(screen.data.ms.length, 5000);
  await set(id, { '/ms/-': 1 });
  await until(() => screen.frames.length === 2);
  assert.deepEqual(Object.keys(screen.frames[1]!.set!), ['/ms']);
  await set(id, { '/ms/0': null });
  await until(() => screen.frames.length === 3);
  assert.equal(screen.data.ms.length, 5000);
  await set(id, { '/ms/0': 7 });
  await until(() => screen.frames.length === 4);
  assert.deepEqual(screen.frames[3]!.set, { '/ms/0': 7 });
});

test('thinning keeps every line of a chart, numbers, pairs and rows without numbers', () => {
  const many = 60_000;
  const two = thin(Array.from({ length: many }, (_, at) => [at, at === 5 ? 9 : 0, at === 50_000 ? -9 : 0])) as number[][];
  assert.ok(two.length <= 5000 && two.some(([, a]) => a === 9) && two.some(([, , b]) => b === -9));
  assert.ok((thin(Array.from({ length: many }, (_, at) => (at === 41_234 ? 7 : 0))) as number[]).includes(7));
  assert.ok(thin(Array.from({ length: many }, () => 'x')).length <= 5000);
});

test('what the person typed in a field is never overwritten by data unless the field is untouched', async (t) => {
  const { put, set, act, look, surfaces, line } = world(t);
  const { id } = await put({ title: 'x', drawing: [{ field: 'Name', at: '/form/name' }, { field: 'Town', at: '/form/town' }], data: { form: { name: 'a', town: 'b' } } });
  const fill = (values: Record<string, unknown>) => act({ type: 'surface-fill', surfaceId: id, set: values });
  await fill({ '/form/name': 'Zoë' });
  assert.match(await set(id, { '/form/name': 'x', '/form/town': 'Orléans' }), /typed in \/form\/name/);
  await set(id, { form: { name: 'y', town: 'Zürich', more: 1 } });
  await set(id, { form: null });
  const screen = look(id);
  await until(() => screen.frames.length === 1);
  assert.deepEqual(screen.data, { form: { name: 'Zoë' } });
  await put({ surface: id, drawing: { field: 'Name', at: '/form/name' }, data: { form: { name: 'z' } } });
  await until(() => screen.frame.version === 2);
  assert.equal(screen.data.form.name, 'Zoë', 'a new version keeps it too');

  await act({ type: 'surface-tell', surfaceId: id, version: line(id).version, name: 'Send', values: { 'form/name': 'Zoë' } });
  assert.equal(await set(id, { '/form/name': '' }), 'Done.', 'once it was told, its agent may empty the field');
  await assert.rejects(surfaces.change('a', { surface: id }), /set is missing/);
});

test('what was typed in a row stays with its row when one above goes away', async (t) => {
  const { put, set, act, look } = world(t);
  const { id } = await put({ title: 'x', drawing: 'x', data: { rows: [{ n: 0 }, { n: 1 }, { n: 2 }] } });
  await act({ type: 'surface-fill', surfaceId: id, set: { '/rows/2/note': 'mine' } });
  await set(id, { '/rows/0': null });
  assert.match(await set(id, { '/rows/1/note': 'theirs', '/rows/0/note': 'free' }), /\/rows\/1\/note/);
  const screen = look(id);
  await until(() => screen.frames.length === 1);
  assert.deepEqual(screen.data.rows, [{ n: 1, note: 'free' }, { n: 2, note: 'mine' }]);
});

test('large data is written once a second, and at the latest when the core goes', async (t) => {
  const all = world(t);
  const { id } = await all.put({ title: 'x', drawing: 'x', data: { text: 'x'.repeat(400_000) } });
  const screen = all.look(id);
  await until(() => screen.frames.length === 1);
  await all.set(id, { n: 1 });
  assert.equal(all.store.surfaces.data(id)!.data.n, undefined);
  await all.restart();
  assert.equal(all.store.surfaces.data(id)!.data.n, 1);
});
