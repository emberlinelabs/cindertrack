import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { openWorld, options, until, type World } from '../chats/tests/world.ts';

const call = async (world: World, chatId: string, name: string, input: object) => (await world.core.desk.call(chatId, name, input, new AbortController().signal))!;
async function drawn(world: World, chatId: string, input: object): Promise<string> {
  const { ok, text } = await call(world, chatId, 'surface_put', { title: 'Bench', ...input });
  assert.ok(ok, text);
  return JSON.parse(text.split('\n')[0]!).surface;
}
const press = (world: World, surfaceId: string, name: string) => world.act({ type: 'surface-tell', surfaceId, version: 1, name, values: {} });
const heard = (world: World, chatId: string) => world.of(chatId, 'words').filter(({ body }) => body.who === 'person' && body.text.startsWith('On the surface "Bench"'));

test('an agent draws, the person presses, and the agent hears it once, also over a restart', async (t) => {
  const world = await openWorld(t, {});
  const chatId = await world.begin('Hello');
  await world.turns(chatId, 1);
  assert.ok(world.startOf(chatId).offers!.some(({ name }) => name === 'surface_put'));
  assert.ok(world.startOf(chatId).skills.some(({ id }) => id === 'draw'));
  const id = await drawn(world, chatId, { drawing: { button: 'Go' } });
  assert.deepEqual(world.store.surfaces.lines().map(({ madeBy, chatId: its }) => [madeBy, its]), [['scripted', chatId]]);

  await press(world, id, 'Go');
  // Before it was told: the row is all there is of it.
  await world.restart();
  await world.turns(chatId, 2);
  assert.equal(heard(world, chatId).length, 1);
  await world.restart();
  await world.send(chatId, 'And?');
  await world.turns(chatId, 3);
  assert.equal(heard(world, chatId).length, 1);
  assert.deepEqual(world.store.surfaces.withDeeds(), []);
});

test('in the middle of a turn it goes into that turn', async (t) => {
  const world = await openWorld(t, {
    work: [{ type: 'turn-began', turnId: 'work-{n}' }, { step: 'person' }, { step: 'await', command: 'steer' }, { step: 'person' }, { type: 'turn-over', turnId: 'work-{n}', how: 'done' }],
  });
  const chatId = await world.begin('work');
  await until('the turn', () => world.chat(chatId).turnId);
  await press(world, await drawn(world, chatId, { drawing: { button: 'Go' } }), 'Go');
  await world.turns(chatId, 1);
  assert.equal(heard(world, chatId).length, 1);
  assert.equal(world.of(chatId, 'turn').length, 1);
});

test('an agent shows a file in the worktree of another chat of its project, and none of another project', async (t) => {
  const world = await openWorld(t, {});
  const folder = path.join(world.root, 'shop');
  fs.mkdirSync(folder);
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: folder });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'first');
  world.store.projects.add({ id: 'shop', name: 'Shop', path: folder, missing: false });
  const [apart, beside, elsewhere] = [await world.begin('One', { projectId: 'shop', ownFolder: true }), await world.begin('Two', { projectId: 'shop' }), await world.begin('Three')];
  const file = path.join(world.chat(apart).folder, 'made.ts');
  fs.writeFileSync(file, 'made');
  assert.notEqual(path.dirname(file), folder);
  const shows = async (chatId: string, name: string) => (await call(world, chatId, 'screen_show', { page: 'files', path: name })).ok;
  assert.deepEqual([await shows(apart, 'made.ts:1'), await shows(beside, `${file}:1`), await shows(elsewhere, file), await shows(beside, 'gone.ts')], [true, true, false, false]);
});

test('a button begins a goal in a chat of its own, with the agent of the surface', async (t) => {
  const world = await openWorld(t, {});
  const chatId = await world.begin('Hello', { options: { ...options, model: 'big' } });
  await world.turns(chatId, 1);
  const surfaceId = await drawn(world, chatId, { drawing: { button: 'Mend it', run: 'mend' }, actions: { mend: { goal: 'Mend the list' } } });
  await world.act({ type: 'surface-agree', surfaceId, bindingId: 'mend', command: 'Mend the list', agreed: true });
  await world.act({ type: 'surface-run', surfaceId, bindingId: 'mend' });
  const [goal] = world.core.goals.lines();
  assert.equal(goal!.title, 'Mend the list');
  assert.deepEqual([goal!.leadChatId === chatId, world.chat(goal!.leadChatId).options.model], [false, 'big']);
  await world.turns(goal!.leadChatId, 1);
  assert.deepEqual(world.said(goal!.leadChatId)[0], '> Mend the list');
});

test('the browser and the simulator cost nothing until somebody opens something', () => {
  const home = `require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'cindertrack-idle-'))`;
  const program = `
    const { createRequire } = await import('node:module');
    const require = createRequire(import.meta.url);
    require('node:child_process').execFile = () => { throw new Error('a program was started'); };
    require('node:module').syncBuiltinESMExports();
    const { createCore } = await import(${JSON.stringify(path.join(import.meta.dirname, '../core.ts'))});
    const home = ${home};
    const core = createCore({ home, environment: () => process.env, address: 'http://127.0.0.1:1/mcp' });
    await core.recovered;
    core.store.projects.add({ id: 'p', name: 'P', path: home, missing: false });
    core.store.chats.add({ id: 'c', projectId: 'p', title: 'c', adapter: 'scripted', folder: home, createdAt: 0, options: { model: null, effort: null, permission: 'ask', fast: false } });
    const names = core.desk.tools('c').map(({ name }) => name).filter((name) => /page|phone/.test(name));
    await core.close();
    require('node:fs').rmSync(home, { recursive: true });
    console.log(JSON.stringify({ names, loaded: Object.keys(require.cache).filter((file) => file.includes('playwright')) }));`;
  assert.deepEqual(JSON.parse(String(execFileSync(process.execPath, ['--input-type=module', '-e', program]))), { names: [], loaded: [] });
});
