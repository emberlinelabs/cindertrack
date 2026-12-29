import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { scriptedAdapter } from '../../adapters/testkit/scripted.ts';
import { AgentVersionsSchema, NewerAgentsSchema, type AgentVersion } from '../../protocol/more-settings.ts';
import type { ShellLine } from '../../protocol/shells.ts';
import { isOlder } from '../../newest.mjs';
import { askNewest, commandFor, versionsOf, whereNewest } from '../agent-versions.ts';
import { sourceOf } from '../../adapters/updates.ts';
import { Refusal } from '../refusal.ts';
import { openHouse, until } from './house.ts';

const line = (id: string, more: Partial<ShellLine>): ShellLine => ({ id, projectId: null, name: '', folder: '/', byAgent: false, state: 'running', exitCode: null, title: '', cols: 80, rows: 24, createdAt: 0, program: null, unseen: false, ...more });

const brewed = 'https://formulae.brew.sh/api/formula/one-agent.json';

async function world(t: TestContext) {
  const clock = { now: 1_000_000_000_000 };
  const there = { version: '1.2.0', file: '/opt/homebrew/Cellar/one-agent/1.2.0/bin/one', two: '0.9.0' };
  const is = { told: true, quiet: true, /** A terminal is over before it is said that it is there. */ atOnce: false, /** No terminal can open. */ full: false, /** The process of the terminals does not answer. */ deaf: false };
  const asked: string[] = [];
  const opened: { line?: string; projectId: string | null }[] = [];
  let hear: (list: ShellLine[]) => void = () => {};
  const adapter = (id: string) => ({
    ...scriptedAdapter(), id, label: id, models: async () => [],
    find: async () => ({ installed: true, version: id === 'one' ? there.version : there.two, path: id === 'one' ? there.file : '/opt/homebrew/Caskroom/two-agent/0.9.0/two', signedIn: true, toDo: null }),
  });
  const house = await openHouse({ services: { now: () => clock.now, adapters: { ids: () => ['one', 'two'], of: async (id: string) => adapter(id) } } });
  const shells: ShellLine[] = [];
  const start = () => versionsOf({
    store: house.store, agents: house.services.agents, environment: () => ({}), now: () => clock.now, news: () => {}, isTold: () => is.told, isQuiet: () => is.quiet,
    shells: {
      async open(wish) {
        await new Promise((resolve) => setTimeout(resolve, 1));
        if (is.full) throw new Refusal(409, 'too-many', 'Close one first.');
        opened.push(wish);
        const id = `s${opened.length}`;
        if (is.atOnce) hear([line(id, { state: 'ended', exitCode: 1 })]);
        return line(id, {});
      },
      async list() {
        if (is.deaf) throw new Error('Nobody is there');
        return shells;
      },
      close: async (id) => void shells.splice(shells.findIndex((one) => one.id === id), 1), onList: (listener) => ((hear = listener), () => {}),
    },
    newestOf: async (from) => (asked.push(from), '1.10.0'),
    sourceOf: () => ({ npm: 'one-agent' }),
  });
  let versions = start();
  t.after(async () => (versions.close(), house.close()));
  const route = (at: number) => versions.routes[at]!;
  const everyone = async () => AgentVersionsSchema.parse((await route(0).run({} as never, {} as never)).body).agents;
  const get = async (): Promise<AgentVersion> => (await everyone())[0]!;
  const update = async (command: string, id = 'one') => route(3).run({ params: { id }, body: { command } } as never, {} as never);
  const updateAll = async (agents: { id: string; command: string }[], when?: string) => route(1).run({ body: { agents, when } } as never, {} as never);
  const told = async () => NewerAgentsSchema.parse((await route(2).run({} as never, {} as never)).body).agents;
  const { token } = await house.pair();
  await house.ask('/api/agents', { token });
  await until(() => house.services.agents.installed().length === 2);
  return { clock, there, is, asked, opened, get, everyone, update, updateAll, told, look: () => versions.look(), wait: () => versions.next(), hearAgain: () => versions.hear(), store: house.store, find: async () => { await house.services.agents.lookAgain('one'); await until(() => house.services.agents.installed()[0]!.path === there.file); }, again: () => (versions.close(), versions = start()), shells, tell: (list: ShellLine[]) => hear(list) };
}

test('the newest version is asked for once a day, where this install gets it from, by the name of the package alone', async (t) => {
  const { clock, asked, get } = await world(t);
  await get();
  await get();
  const now = await get();
  assert.deepEqual([now.version, now.newest, now.isOlder, now.command, asked], ['1.2.0', '1.10.0', true, 'brew upgrade one-agent', [brewed, 'https://formulae.brew.sh/api/cask/two-agent.json']]);
  clock.now += 23 * 60 * 60_000;
  await get();
  assert.equal(asked.length, 2);
  clock.now += 2 * 60 * 60_000;
  await get();
  assert.equal(asked.length, 4);
});

test('a newer version is looked for without a page that asks, and told, unless the person has switched it off', async (t) => {
  const { is, asked, look, told } = await world(t);
  is.told = false;
  look();
  assert.deepEqual([asked, await told()], [[], []]);
  is.told = true;
  look();
  await until(() => asked.length === 2);
  assert.deepEqual(await told(), [{ id: 'one', version: '1.10.0' }, { id: 'two', version: '1.10.0' }]);
  is.told = false;
  assert.deepEqual(await told(), [], 'what is known is not told either');
});

test('all are updated one after the other, and one that fails does not keep the next one', async (t) => {
  const { there, opened, everyone, updateAll, tell } = await world(t);
  await everyone();
  const both = (await everyone()).map(({ id, command }) => ({ id, command: command! }));
  await assert.rejects(updateAll([both[0]!, { id: 'two', command: 'rm -rf /' }]), /Look at the command again/);
  await assert.rejects(updateAll([{ id: 'three', command: 'x' }]), /no such agent/);
  assert.equal(opened.length, 0, 'all of them or none');
  await updateAll(both);
  await until(() => opened.length === 1);
  const states = async () => (await everyone()).map(({ update, waits }) => update?.state ?? waits);
  assert.deepEqual(await states(), ['running', 'turn']);
  tell([line('s1', { state: 'ended', exitCode: 1 })]);
  await until(() => opened.length === 2);
  assert.deepEqual([opened.map((one) => one.line), await states()], [['brew upgrade one-agent; exit', 'brew upgrade --cask two-agent; exit'], ['failed', 'running']]);
  there.two = '1.10.0';
  tell([line('s2', { state: 'ended', exitCode: 0 })]);
  while ((await states())[1] !== 'done') await new Promise((resolve) => setTimeout(resolve, 5));
});

test('they can wait until nothing is at work, and be called off', async (t) => {
  const { is, opened, everyone, updateAll, wait, tell } = await world(t);
  await everyone();
  const both = (await everyone()).map(({ id, command }) => ({ id, command: command! }));
  is.quiet = false;
  await updateAll(both, 'quiet');
  wait();
  assert.deepEqual([opened, (await everyone()).map(({ waits }) => waits)], [[], ['quiet', 'quiet']]);
  await updateAll([], 'never');
  is.quiet = true;
  wait();
  assert.deepEqual([opened, (await everyone()).map(({ waits }) => waits)], [[], [null, null]]);
  is.quiet = false;
  await updateAll(both, 'quiet');
  is.quiet = true;
  wait();
  await until(() => opened.length === 1);
  is.quiet = false;
  tell([line('s1', { state: 'ended', exitCode: 0 })]);
  while ((await everyone())[0]!.update?.state !== 'same') await new Promise((resolve) => setTimeout(resolve, 5));
  wait();
  assert.deepEqual([opened.length, (await everyone())[1]!.waits], [1, 'quiet'], 'work began meanwhile, so the next one waits again');
});

test('two quick presses run it once, and another agent waits its turn, also when it is pressed on its own page', async (t) => {
  const { opened, everyone, update, tell } = await world(t);
  await everyone();
  const [one, other] = await Promise.all([update('brew upgrade one-agent'), update('brew upgrade one-agent')]);
  assert.deepEqual([one, other, opened.length], [{ body: { shellId: 's1' } }, { body: { shellId: 's1' } }, 1]);
  assert.deepEqual(await update('brew upgrade --cask two-agent', 'two'), { body: { shellId: null } });
  assert.deepEqual([(await everyone())[1]!.waits, opened.length], ['turn', 1]);
  tell([line('s1', { state: 'ended', exitCode: 0 })]);
  await until(() => opened.length === 2);
});

test('one that is wanted now does not wait behind one that waits until nothing is at work', async (t) => {
  const { is, opened, everyone, updateAll } = await world(t);
  await everyone();
  is.quiet = false;
  await updateAll([{ id: 'one', command: 'brew upgrade one-agent' }], 'quiet');
  await updateAll([{ id: 'two', command: 'brew upgrade --cask two-agent' }]);
  await until(() => opened.length === 1);
  assert.equal(opened[0]!.line, 'brew upgrade --cask two-agent; exit');
  assert.equal((await everyone())[0]!.waits, 'quiet');
});

test('a core that starts again knows what runs and what waits, and goes on with it', async (t) => {
  const { opened, everyone, updateAll, again, shells, wait } = await world(t);
  const both = (await everyone()).map(({ id, command }) => ({ id, command: command! }));
  await updateAll(both);
  await until(() => opened.length === 1);
  while ((await everyone())[0]!.update?.state !== 'running') await new Promise((resolve) => setTimeout(resolve, 5));
  shells.push(line('s1', {}));
  again();
  wait();
  assert.deepEqual((await everyone()).map(({ update, waits }) => update?.state ?? waits), ['running', 'turn']);
  assert.equal(opened.length, 1, 'the one that runs is not begun again');
  shells[0] = line('s1', { state: 'ended', exitCode: 1 });
  again();
  await until(() => opened.length === 2);
  assert.equal(opened[1]!.line, 'brew upgrade --cask two-agent; exit');
});

test('one that cannot begin any more waits no longer, and the next one begins', async (t) => {
  const { is, there, opened, everyone, updateAll, wait, find } = await world(t);
  const both = (await everyone()).map(({ id, command }) => ({ id, command: command! }));
  is.quiet = false;
  await updateAll(both, 'quiet');
  there.file = '/opt/homebrew/Cellar/another/1.2.0/bin/one';
  await find();
  t.mock.method(console, 'error', () => {});
  is.quiet = true;
  wait();
  await until(() => opened.length === 1);
  assert.equal(opened[0]!.line, 'brew upgrade --cask two-agent; exit');
  const [one] = await everyone();
  assert.deepEqual([one!.waits, one!.command], [null, 'brew upgrade another']);
});

test('an update is under way until its version was read again, and one that is over at once keeps nobody waiting', async (t) => {
  const { is, opened, everyone, update, tell } = await world(t);
  await everyone();
  await update('brew upgrade one-agent');
  tell([line('s1', { state: 'ended', exitCode: 1 })]);
  assert.deepEqual(await update('brew upgrade one-agent'), { body: { shellId: 's1' } }, 'its version is still being read');
  while ((await everyone())[0]!.update?.state !== 'failed') await new Promise((resolve) => setTimeout(resolve, 5));
  is.atOnce = true;
  await update('brew upgrade one-agent');
  await update('brew upgrade --cask two-agent', 'two');
  await until(() => opened.length === 3);
  while ((await everyone()).some(({ update }) => update?.state !== 'failed')) await new Promise((resolve) => setTimeout(resolve, 5));
});

test('one that found no terminal says why on its line, until it is pressed again', async (t) => {
  const { is, everyone, updateAll, told } = await world(t);
  const [one] = await everyone();
  t.mock.method(console, 'error', () => {});
  is.full = true;
  await updateAll([{ id: 'one', command: one!.command! }]);
  assert.deepEqual((await told()).map(({ id }) => id), ['two'], 'what is under way is not told as news');
  while ((await everyone())[0]!.why === null) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual([(await everyone())[0]!.why, (await everyone())[0]!.waits], ['Close one first.', null]);
  is.full = false;
  await updateAll([{ id: 'one', command: one!.command! }]);
  assert.equal((await everyone())[0]!.why, null);
});

test('a terminal opened by a core that ended before it could write it down is found again, also when it is over', async (t) => {
  const { clock, there, store, opened, everyone, shells, again, wait, find } = await world(t);
  await everyone();
  const begun = { at: clock.now, was: '1.2.0' };
  store.settings.set('all', 'agent-updates', { queue: [['one', { command: 'brew upgrade one-agent', when: 'now', begun }]], runs: [] });
  shells.push(line('s0', { name: 'Update one', createdAt: clock.now - 5 }), line('s9', { name: 'Update one', createdAt: clock.now + 5, state: 'ended', exitCode: 0 }));
  there.version = '1.10.0';
  await find();
  again();
  wait();
  while ((await everyone())[0]!.update?.state !== 'done') await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(opened.length, 0, 'the command is not run a second time');
});

test('a terminal the person started again for something else is not taken for the update', async (t) => {
  const { opened, everyone, update, shells } = await world(t);
  await everyone();
  shells.push(line('s9', { name: 'Update one', program: 'vim' }));
  assert.deepEqual(await update('brew upgrade one-agent'), { body: { shellId: 's1' } });
  assert.deepEqual([opened.length, shells.map(({ id }) => id)], [1, ['s9']], 'and what runs in it goes on');
});

test('a core that cannot ask for the terminals at first asks again, and the next one does not wait for good', async (t) => {
  const { is, opened, everyone, updateAll, again, hearAgain } = await world(t);
  const both = (await everyone()).map(({ id, command }) => ({ id, command: command! }));
  await updateAll(both);
  await until(() => opened.length === 1);
  while ((await everyone())[0]!.update?.state !== 'running') await new Promise((resolve) => setTimeout(resolve, 5));
  t.mock.method(console, 'error', () => {});
  is.deaf = true;
  again();
  await hearAgain();
  assert.equal(opened.length, 1);
  is.deaf = false;
  await hearAgain();
  await until(() => opened.length === 2);
});

test('terminals of updates do not pile up: those that went well go with the next one, and the last one of the same agent', async (t) => {
  const { everyone, update, shells } = await world(t);
  await everyone();
  const over = (id: string, name: string, exitCode: number, projectId: string | null = null) => line(id, { name, exitCode, projectId, state: 'ended' });
  shells.push(over('a', 'Update one', 1), over('b', 'Update two', 0), over('c', 'Update of mine', 0), over('d', 'Update two', 1), over('e', 'Update two', 0, 'p'));
  await update('brew upgrade one-agent');
  assert.deepEqual(shells.map(({ id }) => id), ['c', 'd', 'e']);
});

test('a full disk ends neither the look nor an update', async (t) => {
  const { store, opened, look, update } = await world(t);
  const said = t.mock.method(console, 'error', () => {});
  t.mock.method(store.settings, 'set', () => { throw new Error('database or disk is full'); });
  look();
  await update('brew upgrade one-agent');
  assert.equal(opened.length, 1);
  assert.ok(said.mock.callCount() >= 2);
});

test('what is no version is not taken for one', async (t) => {
  const said: unknown[] = [{ version: '1.2.3' }, { version: '0.4.0-rc.1' }, { versions: { stable: '2.5.1' } }, { tag_name: 'v1.64.0' }, { version: '1.2.3,abc' }, { version: '9<script>' }, { version: 'latest' }, { error: 'no' }, 'odd'];
  t.mock.method(globalThis, 'fetch', async () => Response.json(said.shift()));
  const heard: (string | null)[] = [];
  while (said.length > 0) heard.push(await askNewest('https://registry.example/x'));
  assert.deepEqual(heard, ['1.2.3', '0.4.0-rc.1', '2.5.1', '1.64.0', '1.2.3', null, null, null, null]);
});

test('a press runs what was shown in a shell the person sees; one that fails says so and leaves the old one', async (t) => {
  const { there, opened, get, update, tell } = await world(t);
  await assert.rejects(async () => update('rm -rf /'), /Look at the command again/);
  assert.deepEqual(opened, []);
  await update('brew upgrade one-agent');
  assert.deepEqual(opened.map(({ line, projectId }) => [line, projectId]), [['brew upgrade one-agent; exit', null]]);
  assert.equal((await get()).update!.state, 'running');
  await update('brew upgrade one-agent');
  assert.equal(opened.length, 1, 'one at a time');
  const until = async (state: string) => { while ((await get()).update!.state !== state) await new Promise((resolve) => setTimeout(resolve, 5)); };

  tell([line('s1', { state: 'ended', exitCode: 1 })]);
  await until('failed');
  assert.deepEqual([(await get()).version, (await get()).isOlder], ['1.2.0', true]);

  await update('brew upgrade one-agent');
  there.version = '1.10.0';
  tell([line('s2', { state: 'ended', exitCode: 0 })]);
  await until('done');
  while ((await get()).version !== '1.10.0') await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal((await get()).isOlder, false);
});

test('the command belongs to how the agent was installed', (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'cindertrack-versions-'));
  t.after(() => rmSync(home, { recursive: true }));
  const program = (place: string) => {
    const file = path.join(home, place);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, '');
    return file;
  };
  const source = { npm: '@some/agent', own: ['update'] };
  const env = { PATH: path.join(home, 'node/bin') };
  program('node/bin/npm');
  const module = program('node/lib/node_modules/@some/agent/cli.js');
  symlinkSync(module, path.join(home, 'node/bin/agent'));
  const real = (command: string | null) => command?.replace(/(?:\/private)?\/[^ ]*cindertrack-versions-[^/]+/g, '~');
  assert.equal(commandFor(path.join(home, 'node/bin/agent'), source, env), 'npm install -g @some/agent@latest');
  assert.equal(real(commandFor(program('own/lib/node_modules/@some/agent/cli.js'), source, env)), 'npm install -g --prefix ~/own @some/agent@latest');
  assert.equal(commandFor(program('.bun/install/global/node_modules/@some/agent/cli.js'), source, env), 'bun add -g @some/agent@latest');
  assert.equal(commandFor(program('project/node_modules/@some/agent/cli.js'), source, env), null);
  assert.equal(real(commandFor(program('it has/bin/agent'), source, env)), "'~/it has/bin/agent' update");
  assert.equal(commandFor(program('x/bin/agent'), { npm: '@some/agent' }, env), null);
});

test('who says what the newest version is belongs to how the agent was installed', () => {
  const source = { npm: '@some/agent', github: 'some/agent' };
  assert.equal(whereNewest('/usr/lib/node_modules/@some/agent/cli.js', source), 'https://registry.npmjs.org/@some/agent/latest');
  assert.equal(whereNewest('/opt/homebrew/Caskroom/agent@latest/1.0.0/agent', source), 'https://formulae.brew.sh/api/cask/agent%40latest.json');
  assert.equal(whereNewest('/home/x/.local/bin/agent', { github: 'some/agent' }), 'https://api.github.com/repos/some/agent/releases/latest');
  assert.deepEqual([whereNewest('/x/agent', { own: ['update'] }), whereNewest('/x/agent', undefined)], [null, null]);
});

test('an agent that went over to another package is held against the one it came from', () => {
  assert.deepEqual([sourceOf('opencode', '1.19.0')?.npm, sourceOf('opencode', '2.6.7')?.npm, sourceOf('opencode', null)?.npm], ['opencode-ai', '@opencode/cli', '@opencode/cli']);
  assert.deepEqual([sourceOf('kimi', '1.40.0'), sourceOf('kimi', '2.11.0')?.npm], [{}, '@moonshot-ai/kimi-code']);
  assert.equal(sourceOf('nobody', '1.0.0'), undefined);
});

test('numbers count as numbers, and what comes before a release is older than it', () => {
  assert.deepEqual([['1.9.0', '1.10.0'], ['1.10.0', '1.9.0'], ['0.3.0-rc.4', '0.3.0'], ['0.3.0', '0.3.0-rc.4'], ['0.3.0-rc.4', '0.3.0-rc.10'], ['2.0.0', '2.0.0'], ['odd', '1.0.0']].map(([a, b]) => isOlder(a!, b!)), [true, false, true, false, true, false, false]);
});
