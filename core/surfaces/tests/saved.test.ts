import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { newId } from '../../../protocol/ids.ts';
import { until } from '../../tests/house.ts';
import { world } from './help.ts';

const drawing = [{ chart: '{/ms}' }, { field: 'Name', at: '/name' }, { button: 'Again', run: 'again' }];
const bench = { title: 'Bench', drawing, data: { ms: [3, 4], name: '' }, sources: { '/ms': { command: 'cat ms.json', label: 'Times' } }, actions: { again: 'true' } };

test('to .cindertrack/surfaces/<name>/ and back, plain and sorted', async (t) => {
  const { put, act, look, folder, line, surfaces, store } = world(t);
  const { id } = await put(bench);
  await act({ type: 'surface-fill', surfaceId: id, set: { '/name': 'Zoë' } });
  await act({ type: 'surface-save', surfaceId: id, name: 'bench' });
  assert.equal(line(id).savedAs, 'bench');
  const place = path.join(folder, '.cindertrack/surfaces/bench');
  assert.deepEqual(readdirSync(place).sort(), ['drawing.json', 'surface.json']);
  assert.equal(readFileSync(path.join(place, 'surface.json'), 'utf8'), `${JSON.stringify({
    actions: { again: { command: 'true', label: 'again' } },
    data: { ms: [3, 4] },
    kind: 'drawing',
    madeBy: 'one',
    sources: { '/ms': { command: 'cat ms.json', label: 'Times' } },
    title: 'Bench',
  }, null, 2)}\n`, 'what a person typed does not go into the project');
  assert.deepEqual(JSON.parse(readFileSync(path.join(place, 'drawing.json'), 'utf8')), drawing);

  assert.deepEqual(surfaces.saved('p'), [{ name: 'bench', title: 'Bench', kind: 'drawing' }]);
  const again = newId();
  const open = () => act({ type: 'surface-open', projectId: 'p', name: 'bench', surfaceId: again });
  await open();
  await open();
  const screen = look(again);
  await until(() => screen.frames.length > 0);
  assert.deepEqual([screen.data, line(again).chatId, line(again).madeBy, line(again).savedAs], [{ ms: [3, 4] }, null, 'one', 'bench']);
  assert.equal(store.surfaces.lines().length, 2);
  await assert.rejects(act({ type: 'surface-tell', surfaceId: again, version: 1, name: 'x', values: {} }), { code: 'no-agent' });
  await assert.rejects(act({ type: 'surface-open', projectId: 'p', name: 'gone', surfaceId: newId() }), /no \.cindertrack\/surfaces\/gone\/surface\.json/);
});

test("another provider's agent opens it, changes it, saves it", async (t) => {
  const { put, addChat, folder, line } = world(t);
  await put({ ...bench, save: 'bench' });
  addChat('b', { adapter: 'two' });
  const theirs = await put({ file: '.cindertrack/surfaces/bench' }, 'b');
  assert.deepEqual([line(theirs.id).title, line(theirs.id).chatId, line(theirs.id).madeBy], ['Bench', 'b', 'two']);
  assert.match((await put({ surface: theirs.id }, 'b')).text, /cat ms\.json[^]*chart/, 'it can read what stands there');
  await put({ surface: theirs.id, page: { height: 300, body: '<b>Bench</b>' }, save: 'bench' }, 'b');
  const place = path.join(folder, '.cindertrack/surfaces/bench');
  assert.deepEqual(readdirSync(place).sort(), ['page.html', 'surface.json'], 'the drawing it was goes away');
  assert.equal(readFileSync(path.join(place, 'page.html'), 'utf8'), '<b>Bench</b>');
  assert.match((await put({ file: '.cindertrack/surfaces/bench/surface.json' })).text, /"version":1/);

  await assert.rejects(put({ title: 'Other', drawing: 'x', save: 'bench' }), /already/);
  await assert.rejects(put({ title: 'Other', drawing: 'x', save: '../up' }), /no name for a folder/);
  addChat('careful', { permission: 'ask' });
  await assert.rejects(put({ title: 'Other', drawing: 'x', save: 'other' }, 'careful'), /the person has to save it/);
  assert.equal(existsSync(path.join(folder, '.cindertrack/surfaces/other')), false);
});

test('bindings of a surface that came with a cloned repository are asked for anew', async (t) => {
  const { put, act, agree, look, folder, home } = world(t);
  const { id } = await put(bench);
  await agree(id, '/ms', 'cat ms.json');
  await agree(id, 'again', 'true');
  await act({ type: 'surface-save', surfaceId: id, name: 'bench' });
  cpSync(path.join(folder, '.cindertrack'), path.join(home, '.cindertrack'), { recursive: true });
  for (const projectId of ['q', 'p']) {
    const opened = newId();
    await act({ type: 'surface-open', projectId, name: 'bench', surfaceId: opened });
    const screen = look(opened);
    await until(() => screen.frames.length > 0);
    assert.deepEqual(screen.frame.bindings!.map(({ state }) => state), ['asked', 'asked'], projectId);
    await assert.rejects(act({ type: 'surface-run', surfaceId: opened, bindingId: 'again' }), { code: 'not-agreed' });
  }
});

test('a folder or a file that is a link out of the project is neither read nor written', async (t) => {
  const { put, act, folder, home, write } = world(t);
  mkdirSync(path.join(home, 'elsewhere'));
  mkdirSync(path.join(folder, '.cindertrack/surfaces'), { recursive: true });
  symlinkSync(path.join(home, 'elsewhere'), path.join(folder, '.cindertrack/surfaces/out'));
  const { id } = await put(bench);
  await assert.rejects(act({ type: 'surface-save', surfaceId: id, name: 'out' }), /outside the project/);
  assert.deepEqual(readdirSync(path.join(home, 'elsewhere')), []);
  write('.cindertrack/surfaces/sly/surface.json', '{"title": "x", "kind": "page", "madeBy": "<b>us</b>"}');
  symlinkSync(path.join(home, 'store.db'), path.join(folder, '.cindertrack/surfaces/sly/page.html'));
  await assert.rejects(act({ type: 'surface-open', projectId: 'p', name: 'sly', surfaceId: newId() }), /outside the project/);
});

test('a file somebody broke by hand says what is wrong with it', async (t) => {
  const { put, write, surfaces } = world(t);
  write('.cindertrack/surfaces/a/surface.json', '{"title": ');
  write('.cindertrack/surfaces/b/surface.json', '{"kind": "film"}');
  await assert.rejects(put({ file: '.cindertrack/surfaces/a' }), /surface\.json is no JSON/);
  await assert.rejects(put({ file: '.cindertrack/surfaces/b' }), /title[^]*kind/);
  assert.deepEqual(surfaces.saved('p'), []);
});
