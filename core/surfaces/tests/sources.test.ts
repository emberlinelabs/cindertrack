import assert from 'node:assert/strict';
import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { newId } from '../../../protocol/ids.ts';
import { until } from '../../tests/house.ts';
import { sourcesOf } from '../sources.ts';
import { world } from './help.ts';

const runsIn = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').length - 1 : 0);

test('a command is asked for once, word for word, and runs in the project\'s folder', async (t) => {
  const { put, act, agree, look, folder } = world(t);
  const { id, text } = await put({ title: 'x', drawing: 'x', sources: { '/at': 'pwd; echo no >&2' }, actions: { same: 'true' } });
  assert.match(text, /asked whether this may run: pwd; echo no >&2 \| true/);
  const screen = look(id);
  await until(() => screen.binding('/at') !== undefined);
  assert.equal(screen.binding('/at')!.state, 'asked');
  await assert.rejects(act({ type: 'surface-run', surfaceId: id, bindingId: '/at' }), { code: 'not-agreed' });
  await assert.rejects(agree(id, '/at', 'pwd'), { code: 'changed' });
  await assert.rejects(agree(id, '/at', 'pwd; echo no >&2', 5), { code: 'changed' }, 'the clock is part of what is agreed to');
  await agree(id, '/at', 'pwd; echo no >&2');
  await until(() => screen.data.at !== undefined);
  assert.ok(screen.data.at.endsWith(path.basename(folder)) && !screen.data.at.includes('\n'), 'only what it answers, not its complaints');

  const same = await put({ surface: id, drawing: 'y', sources: { '/at': { command: 'pwd; echo no >&2', label: 'Where' } } });
  assert.doesNotMatch(same.text, /pwd/, 'asked once');
  assert.match((await put({ surface: id, sources: { '/at': 'pwd;  echo no >&2' } })).text, /pwd;  echo/, 'one space more is another command');
  assert.match((await put({ surface: id, sources: { '/at': { command: 'pwd; echo no >&2', every: 5 } } })).text, /pwd/);
});

test('what was agreed to for a press does not begin to run by itself', async (t) => {
  const { put, agree, store } = world(t);
  const { id } = await put({ title: 'x', drawing: 'x', actions: { ship: 'true' } });
  await agree(id, 'ship', 'true');
  await put({ surface: id, sources: { '/a': 'true' }, actions: { go: { command: 'true', label: 'ship' } } });
  assert.deepEqual(store.surfaces.bindings(id).map((row) => [row.id, row.state]), [['ship', 'resting'], ['/a', 'asked'], ['go', 'resting']]);
});

test('under another label a command for a press asks again, and so does each button of a page that was drawn anew', async (t) => {
  const { put, act, agree, store, write, folder } = world(t);
  const states = (id: string) => store.surfaces.bindings(id).map((row) => row.state);
  const publish = (label: string) => ({ go: { command: 'while [ ! -f go ]; do sleep 0.02; done; echo out >> runs', label } });
  const { command } = publish('').go;
  const { id } = await put({ title: 'Shop', drawing: { button: 'Publish the site', run: 'go' }, actions: publish('Publish the site') });
  await agree(id, 'go', command);
  await put({ surface: id, drawing: ['Ready', { button: 'Publish the site', run: 'go' }], actions: publish('Publish the site') });
  assert.deepEqual(states(id), ['resting'], 'the same button in another drawing');
  await act({ type: 'surface-run', surfaceId: id, bindingId: 'go' });
  const relabelled = await put({ surface: id, drawing: { button: 'Show the results', run: 'go' }, actions: publish('Show the results') });
  assert.match(relabelled.text, /asked whether this may run/);
  await assert.rejects(act({ type: 'surface-run', surfaceId: id, bindingId: 'go' }), { code: 'not-agreed' });
  // What runs already was agreed to; its end agrees to nothing.
  write('go', '');
  await until(() => runsIn(path.join(folder, 'runs')) === 1 && store.surfaces.bindings(id)[0]!.ran !== null);
  assert.deepEqual(states(id), ['asked']);

  // Two buttons that do the same are two questions if they do not say the same.
  await put({ surface: id, actions: { ...publish('Show the results'), other: { command, label: 'Publish the site' } } });
  await agree(id, 'other', command);
  assert.deepEqual(states(id), ['asked', 'resting']);

  const page = await put({ title: 'Shop', page: '<button data-run="go">Publish</button>', actions: publish('Publish') });
  await agree(page.id, 'go', command);
  await put({ surface: page.id, data: { count: 1 } });
  assert.deepEqual(states(page.id), ['resting']);
  await put({ surface: page.id, page: '<button data-run="go">Show the results</button>' });
  assert.deepEqual(states(page.id), ['asked']);
});

test('the limits of checks hold for it, and one that fails says so on the surface', async (t) => {
  const { put, act, agree, look, store } = world(t);
  store.settings.set('p', 'checkMinutes', 0.002);
  const { id } = await put({ title: 'x', drawing: 'x', actions: { slow: 'sleep 30', bad: 'echo broken; exit 3', good: 'echo fine' } });
  const screen = look(id);
  for (const [name, command] of [['slow', 'sleep 30'], ['bad', 'echo broken; exit 3'], ['good', 'echo fine']] as const) {
    await agree(id, name, command);
    await act({ type: 'surface-run', surfaceId: id, bindingId: name });
  }
  await until(() => ['slow', 'bad'].every((name) => screen.binding(name)?.state === 'failed') && Boolean(screen.binding('good')?.ran));
  assert.match(screen.binding('slow')!.ran!.said!, /Stopped after 0 minutes/);
  assert.match(screen.binding('bad')!.ran!.said!, /broken\nExit code 3/);
  assert.deepEqual([screen.binding('good')!.state, screen.binding('good')!.ran!.said], ['resting', undefined]);
});

test('it runs only while somebody looks', async (t) => {
  const { put, agree, look, folder } = world(t);
  const { id } = await put({ title: 'x', drawing: 'x', sources: { '/n': 'echo x >> runs; wc -l < runs' } });
  const runs = path.join(folder, 'runs');
  await agree(id, '/n', 'echo x >> runs; wc -l < runs');
  const hidden = look(id, false);
  await until(() => hidden.binding('/n')?.state === 'resting');
  assert.equal(runsIn(runs), 0, 'a page in the back is nobody who looks');
  const screen = look(id);
  await until(() => screen.data.n === 1);
  screen.away();
  look(id);
  await until(() => hidden.binding('/n')?.state === 'resting');
  assert.equal(runsIn(runs), 1, 'whoever comes back at once finds what stood there');
});

test('a rule written later stops a source that runs by itself, and one that is there refuses a new one; a button is the person\'s press', async (t) => {
  const { put, agree, look, addChat, store, surfaces, act, folder } = world(t);
  addChat('b', { permission: 'ask' });
  const rule = (text: string, how: 'refuse' | 'ask') => { store.rules.add({ id: text, projectId: null, of: 'command', text, how, at: Date.now() }); surfaces.heedRules(); };
  const { id } = await put({ title: 'x', drawing: 'x', sources: { '/no': { command: 'echo no', every: 1 }, '/look': { command: 'echo look', every: 1 } }, actions: { go: 'echo no >> pressed' } }, 'b');
  await agree(id, '/no', 'echo no', 1);
  await agree(id, '/look', 'echo look', 1);
  await agree(id, 'go', 'echo no >> pressed');
  const screen = look(id);
  await until(() => screen.data.no === 'no' && screen.data.look === 'look');
  rule('echo no', 'refuse');
  rule('echo look', 'ask');
  const states = () => ['/no', '/look', 'go'].map((one) => store.surfaces.bindings(id).find((row) => row.id === one)!.state);
  assert.deepEqual(states(), ['refused', 'asked', 'resting']);
  await act({ type: 'surface-run', surfaceId: id, bindingId: 'go' });
  await until(() => runsIn(path.join(folder, 'pressed')) === 1);
  await agree(id, '/look', 'echo look', 1);
  assert.equal(states()[1], 'resting', 'this yes is younger than the rule');
  const other = await put({ title: 'y', drawing: 'y', sources: { '/a': 'echo no thanks' } }, 'b');
  assert.match(other.text, /echo no thanks does not run\. A rule of the person refuses this: "echo no"/);
  assert.doesNotMatch(other.text, /is asked whether/);
});

test('or every so often if the person agreed to that, also after a restart, and each answer goes to the end of the list', async (t) => {
  const all = world(t);
  const command = 'echo x >> runs; wc -l < runs';
  const { id } = await all.put({ title: 'x', drawing: { chart: '{/n}' }, sources: { '/n/-': { command, every: 1 } } });
  await all.agree(id, '/n/-', command, 1);
  const kept = () => (all.store.surfaces.data(id)?.data.n ?? []) as number[];
  await until(() => kept().length === 1);
  await all.restart();
  await until(() => kept().length >= 2, 'nobody looks, and it goes on');
  const screen = all.look(id);
  await until(() => screen.data.n?.length >= 3);
  assert.deepEqual(screen.data.n.slice(0, 3), [1, 2, 3]);
});

test('in a folder that was taken back nothing of a surface runs on or begins again, and it is neither opened nor saved there', async (t) => {
  const all = world(t);
  const command = 'echo $$ > pid; exec sleep 60';
  const { id } = await all.put({ title: 'x', drawing: 'x', sources: { '/n': { command, every: 1 }, '/f': { file: 'f' } } });
  await all.act({ type: 'surface-save', surfaceId: id, name: 'kept' });
  await all.agree(id, '/n', command, 1);
  const pid = () => Number(readFileSync(path.join(all.folder, 'pid'), 'utf8'));
  await until(() => existsSync(path.join(all.folder, 'pid')) && pid() > 0);
  all.shut.add(all.folder);
  all.surfaces.leaveProject('p');
  await until(() => { try { return !process.kill(pid(), 0); } catch { return true; } });

  // Whoever is told of a chat, looks, pins or starts the core again comes past it.
  await all.restart();
  const screen = all.look(id);
  await all.act({ type: 'surface-pin', surfaceId: id, pinned: true });
  await until(() => screen.binding('/n') !== undefined, 'it can still be read');
  assert.equal(screen.binding('/n')!.state, 'resting');
  await assert.rejects(all.act({ type: 'surface-save', surfaceId: id, name: 'other' }), { code: 'outside' });
  await assert.rejects(all.act({ type: 'surface-tell', surfaceId: id, version: 1, name: 'go', values: {} }), { code: 'outside' });
  await assert.rejects(all.act({ type: 'surface-fill', surfaceId: id, set: { '/a': 1 } }), { code: 'outside' });
  await assert.rejects(all.act({ type: 'surface-back', surfaceId: id, version: 1 }), { code: 'outside' });
  assert.throws(() => all.surfaces.versions(id), { code: 'outside' });
  await assert.rejects(all.act({ type: 'surface-open', projectId: 'p', name: 'kept', surfaceId: newId() }), { code: 'not-found' });
  all.shut.clear();
  await all.act({ type: 'surface-pin', surfaceId: id, pinned: false });
  await until(() => screen.binding('/n')!.state === 'running');
});

test('its clock stops when the surface is closed or its chat put away, but not when it is pinned', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  let runs = 0;
  const surface = { id: 's', pinned: false, closedAt: null as number | null };
  const chat = { isPutAway: false };
  const row = { id: '/n', path: '/n', state: 'resting', does: { type: 'command', command: 'x', every: 10 }, ran: null };
  const sources = sourcesOf({
    actions: { begin: async () => void runs++ } as any,
    bindings: () => [row] as any,
    surface: () => surface as any,
    place: () => ({}) as any,
    isLooked: () => false,
    isPutAway: () => chat.isPutAway,
    now: () => Date.now(),
  });
  /** How often it ran in half a minute. */
  const inHalfAMinute = async () => {
    sources.tend('s');
    const before = runs;
    for (let second = 0; second < 30; second++) {
      t.mock.timers.tick(1000);
      await Promise.resolve();
      await Promise.resolve();
    }
    return runs - before;
  };
  assert.equal(await inHalfAMinute(), 3);
  chat.isPutAway = true;
  assert.equal(await inHalfAMinute(), 0);
  surface.pinned = true;
  assert.equal(await inHalfAMinute(), 3);
  surface.closedAt = 5;
  assert.equal(await inHalfAMinute(), 0);
  surface.closedAt = null;
  row.state = 'refused';
  assert.equal(await inHalfAMinute(), 0);
});

test('a file source follows the file, also one that is not there yet, and reads JSON as data', async (t) => {
  const { put, look, write } = world(t);
  const { id } = await put({ title: 'x', drawing: { log: '{/log}' }, sources: { '/log': { file: 'out/run.log' }, '/rows': { file: 'rows.json' } } });
  write('rows.json', '[1, 2]');
  const screen = look(id);
  await until(() => screen.binding('/log')?.state === 'failed' && screen.data.rows !== undefined);
  assert.match(screen.binding('/log')!.ran!.said!, /no such file: out\/run\.log/);
  assert.deepEqual(screen.data.rows, [1, 2]);
  write('out/run.log', 'one\n');
  await until(() => screen.data.log === 'one' && screen.binding('/log')?.state === 'resting');
  write('out/run.log', 'one\ntwo\n');
  await until(() => screen.data.log === 'one\ntwo');
});

test('an action pressed twice runs once at a time', async (t) => {
  const { put, act, agree, look, folder, write } = world(t);
  const command = 'echo x >> runs; until [ -e go ]; do sleep 0.02; done';
  const { id } = await put({ title: 'x', drawing: { button: 'Go', run: 'go' }, actions: { go: command } });
  await agree(id, 'go', command);
  const screen = look(id);
  const press = () => act({ type: 'surface-run', surfaceId: id, bindingId: 'go' });
  await press();
  const runs = path.join(folder, 'runs');
  await until(() => runsIn(runs) === 1 && screen.binding('go')?.state === 'running');
  await press();
  write('go', '');
  await until(() => screen.binding('go')?.state === 'resting');
  assert.equal(runsIn(runs), 1);
  await press();
  await until(() => runsIn(runs) === 2);
});

test('none of them can name a path outside the project, also not by way of a link', async (t) => {
  const { put, act, look, folder, home, surfaces } = world(t);
  writeFileSync(path.join(home, 'secret'), 'secret');
  symlinkSync(path.join(home, 'secret'), path.join(folder, 'link'));
  symlinkSync(home, path.join(folder, 'up'));
  for (const file of ['../secret', path.join(home, 'secret'), 'link', 'up/secret', 'a/../../secret'])
    for (const its of [{ sources: { '/a': { file } } }, { actions: { a: { open: file } } }])
      assert.match((await surfaces.put('a', null, { title: 'x', drawing: 'x', ...its })).text, /outside the project/, file);
  const { id } = await put({ title: 'x', drawing: 'x', sources: { '/a': { file: 'later' } }, actions: { a: { open: 'later' } } });
  symlinkSync(path.join(home, 'secret'), path.join(folder, 'later'));
  const screen = look(id);
  await until(() => screen.binding('/a')?.state === 'failed');
  await act({ type: 'surface-run', surfaceId: id, bindingId: 'a' });
  await until(() => screen.binding('a')?.state === 'failed');
  assert.equal(screen.data.a, undefined);
});

test('the state of chats is that of its own and their helpers, of no other', async (t) => {
  const { put, look, addChat, store } = world(t);
  addChat('fox', { parentChatId: 'a' });
  addChat('stranger');
  const { id } = await put({ title: 'x', drawing: 'x', sources: { '/chats': { state: 'chats' }, '/git': { state: 'git' }, '/goals': { state: 'goals' }, '/plan': { state: 'plan' } } });
  const screen = look(id);
  await until(() => screen.data.chats && screen.data.git && screen.data.goals && screen.data.plan);
  assert.deepEqual(screen.data.chats.map(({ id: its, isHelper }: any) => [its, isHelper]).sort(), [['a', false], ['fox', true]]);
  store.chats.change('fox', { state: 'working' });
  await until(() => screen.data.chats.some(({ state }: any) => state === 'working'));
});

test('a goal begins only when its words were agreed to', async (t) => {
  const { put, act, agree, begun } = world(t);
  const { id } = await put({ title: 'x', drawing: 'x', actions: { mend: { goal: 'Mend the list' } } });
  const press = () => act({ type: 'surface-run', surfaceId: id, bindingId: 'mend' });
  await assert.rejects(press(), { code: 'not-agreed' });
  await agree(id, 'mend', 'Mend the list');
  await press();
  assert.deepEqual(begun, ['p Mend the list']);
});

test('a command that was changed or whose surface was closed is ended, and its late answer is not taken', async (t) => {
  const { put, act, agree, look, folder } = world(t);
  const command = 'touch began; sleep 30; echo late';
  const { id } = await put({ title: 'x', drawing: 'x', sources: { '/a': command } });
  const screen = look(id);
  await agree(id, '/a', command);
  await until(() => existsSync(path.join(folder, 'began')));
  await act({ type: 'surface-close', surfaceId: id, closed: true });
  await until(() => screen.binding('/a')?.state === 'resting');
  assert.equal(screen.data.a, undefined);
});
