import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { bringsOf } from '../../brings.ts';
import { agentFolderOf } from '../folders.ts';
import { omp } from '../index.ts';
import { ompPlaces } from '../places.ts';
import { makeWorld } from './help.ts';

test('OMP is found with its version, and says how to sign in or to bring it up to date', async () => {
  const found = async (mood: object) => {
    const world = makeWorld();
    world.mood(mood);
    const { installed, version, signedIn, toDo } = await omp.find(world.environment);
    return [installed, version, signedIn, toDo];
  };
  assert.deepEqual(await found({}), [true, '19.8.11', true, null]);
  assert.deepEqual(await found({ signedOut: true }), [true, '19.8.11', false, { command: 'omp login' }]);
  assert.deepEqual(await found({ noModels: true }), [true, '19.8.11', false, { command: 'omp login' }]);
  assert.deepEqual(await found({ version: '19.8.10' }), [true, '19.8.10', null, { command: 'omp update' }]);
  assert.equal((await omp.find({ HOME: '/nowhere', PATH: '/nowhere' })).installed, false);
});

test('before the person has asked for it, only its version is looked at', async () => {
  const world = makeWorld();
  assert.deepEqual(await omp.find(world.environment, true), { installed: true, version: '19.8.11', path: `${world.root}/bin/omp`, signedIn: null, toDo: null });
  assert.deepEqual(world.heard(), []);
});

test('its models come with their own efforts, and nothing of a project or a chat is made for that', async () => {
  const world = makeWorld();
  const models = await omp.models(world.environment);
  assert.deepEqual(models.map(({ id, label, efforts, context, isStandard }) => [id, label, efforts, context, isStandard]), [
    ['opencode-go/deepseek-v4.1-flash', 'DeepSeek V4.1 Flash 1214', ['off', 'low', 'high', 'max'], 1_000_000, true], ['apple/on-device', 'Apple AFM 3 Core Advanced', [], 8192, undefined],
  ]);
  await omp.models(world.environment);
  const starts = world.heard('started');
  assert.equal(starts.length, 1);
  assert.deepEqual([starts[0]!.words.includes('--no-session'), starts[0]!.words.includes('--no-tools'), starts[0]!.folder], [true, false, world.home]);
  omp.forgetModels!();
  await omp.models(world.environment);
  assert.equal(world.heard('started').length, 2, 'the person wants them anew');
});

test('what can be typed after "/" is what OMP says, and a folder that brings something along is not entered for it', async () => {
  const world = makeWorld();
  assert.deepEqual(await omp.commands!(world.environment, world.folder), [{ name: 'usage', note: 'Show usage', hint: null }, { name: 'compact', note: null, hint: '[focus]' }]);
  writeFileSync(path.join(world.folder, '.mcp.json'), '{"mcpServers":{"x":{"command":"y"}}}');
  await omp.commands!(world.environment, world.folder);
  assert.deepEqual(world.heard('started').map(({ folder }) => folder), [world.folder, world.home]);
});

test('a command of ours that waits for the person is answered before the shell of OMP ends it', () => {
  assert.ok(omp.longestCall! < 300_000, 'after which OMP would not hear the answer');
});

test('the folder of OMP is where its own variables say', () => {
  const of = (environment: NodeJS.ProcessEnv) => agentFolderOf({ HOME: '/h', ...environment });
  assert.equal(of({}), '/h/.omp/agent');
  assert.equal(of({ PI_CONFIG_DIR: '.other' }), '/h/.other/agent');
  assert.equal(of({ PI_CODING_AGENT_DIR: '/own' }), '/own');
  // OMP takes a "~" in it as a name like any other; Pi does not.
  assert.equal(of({ PI_CODING_AGENT_DIR: '~/own' }), path.resolve('~/own'));
  assert.equal(of({ OMP_PROFILE: 'work', PI_CODING_AGENT_DIR: '/own' }), '/h/.omp/profiles/work/agent');
  assert.equal(of({ OMP_PROFILE: '', PI_PROFILE: 'work' }), '/h/.omp/agent');
});

test('a server is written with its kind, and what we do not know of it stays', () => {
  const [{ file, form }] = ompPlaces.person({ home: '/h', environment: {}, project: null }).servers as [ReturnType<typeof ompPlaces.person>['servers'][number]];
  assert.equal(file, '/h/.omp/agent/mcp.json');
  assert.deepEqual(form.write({ address: 'https://x.example/mcp' }), { type: 'http', url: 'https://x.example/mcp' });
  assert.deepEqual(['timeout', 'auth', 'enabled'].filter((name) => form.known.includes(name)), []);
});

test('all by which a folder starts something in OMP is told, also what is made for other agents, and mere words are not', () => {
  const world = makeWorld();
  const write = (name: string, text: string) => {
    mkdirSync(path.dirname(path.join(world.folder, name)), { recursive: true });
    writeFileSync(path.join(world.folder, name), text);
  };
  const files = ['.omp/config.yml', '.omp/extensions/x.ts', '.omp/hooks/pre/y.ts', '.omp/.mcp.json', 'mcp.json', '.mcp.json', '.claude/mcp.json', '.claude/.mcp.json', '.codex/config.toml', 'opencode.json', 'opencode.jsonc', '.opencode/opencode.json'];
  for (const file of files) write(file, 'x: y');
  write('.omp/mcp.json', '{"mcpServers":{"z":{"command":"run-z"}}}');
  for (const file of ['AGENTS.md', '.omp/AGENTS.md', '.omp/skills/tidy/SKILL.md', '.claude/settings.json', '.claude/commands/fix.md']) write(file, 'Be kind.');
  const told = bringsOf(ompPlaces, world.folder, { home: world.home, environment: {} });
  assert.deepEqual([...new Set(told.map(({ file }) => file))].sort(), [...files, '.omp/mcp.json'].sort());
  assert.deepEqual(told.filter(({ kind }) => kind === 'server').map(({ name, runs }) => [name, runs]), [['z', 'run-z']]);
});
