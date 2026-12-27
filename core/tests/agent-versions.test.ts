import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { scriptedAdapter } from '../../adapters/testkit/scripted.ts';
import { AgentVersionsSchema, type AgentVersion } from '../../protocol/more-settings.ts';
import type { ShellLine } from '../../protocol/shells.ts';
import { isOlder } from '../../newest.mjs';
import { commandFor, versionsOf } from '../agent-versions.ts';
import { openHouse, until } from './house.ts';

const line = (id: string, more: Partial<ShellLine>): ShellLine => ({ id, projectId: null, name: '', folder: '/', byAgent: false, state: 'running', exitCode: null, title: '', cols: 80, rows: 24, createdAt: 0, program: null, unseen: false, ...more });

async function world(t: TestContext) {
  const clock = { now: 1_000_000_000_000 };
  const there = { version: '1.2.0', file: '/opt/homebrew/Cellar/one-agent/1.2.0/bin/one' };
  const asked: string[] = [];
  const opened: { line?: string; projectId: string | null }[] = [];
  let hear: (list: ShellLine[]) => void = () => {};
  const adapter = { ...scriptedAdapter(), id: 'one', label: 'One', models: async () => [], find: async () => ({ installed: true, version: there.version, path: there.file, signedIn: true, toDo: null }) };
  const house = await openHouse({ services: { now: () => clock.now, adapters: { ids: () => ['one'], of: async () => adapter } } });
  const versions = versionsOf({
    store: house.store, agents: house.services.agents, environment: () => ({}), now: () => clock.now, news: () => {},
    shells: { open: async (wish) => (opened.push(wish), line(`s${opened.length}`, {})), onList: (listener) => ((hear = listener), () => {}) },
    newestOf: async (name) => (asked.push(name), '1.10.0'),
    sourceOf: () => ({ npm: 'one-agent' }),
  });
  t.after(async () => (versions.close(), house.close()));
  const [list, press] = versions.routes;
  const get = async (): Promise<AgentVersion> => AgentVersionsSchema.parse((await list!.run({} as never, {} as never)).body).agents[0]!;
  const update = (command: string) => press!.run({ params: { id: 'one' }, body: { command } } as never, {} as never);
  const { token } = await house.pair();
  await house.ask('/api/agents', { token });
  await until(() => house.services.agents.installed().length === 1);
  return { clock, there, asked, opened, get, update, tell: (list: ShellLine[]) => hear(list) };
}

test('the newest version is asked for once a day, by the name of the package alone', async (t) => {
  const { clock, asked, get } = await world(t);
  await get();
  await get();
  const now = await get();
  assert.deepEqual([now.version, now.newest, now.isOlder, now.command, asked], ['1.2.0', '1.10.0', true, 'brew upgrade one-agent', ['one-agent']]);
  clock.now += 23 * 60 * 60_000;
  await get();
  assert.equal(asked.length, 1);
  clock.now += 2 * 60 * 60_000;
  await get();
  assert.equal(asked.length, 2);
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

test('numbers count as numbers, and what comes before a release is older than it', () => {
  assert.deepEqual([['1.9.0', '1.10.0'], ['1.10.0', '1.9.0'], ['0.3.0-rc.4', '0.3.0'], ['0.3.0', '0.3.0-rc.4'], ['0.3.0-rc.4', '0.3.0-rc.10'], ['2.0.0', '2.0.0'], ['odd', '1.0.0']].map(([a, b]) => isOlder(a!, b!)), [true, false, true, false, true, false, false]);
});
