import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';

import type { Trust } from '../../protocol/trust.ts';
import { agentFileRoutes } from '../agent-files/routes.ts';
import { newFolder } from '../git/tests/repositories.ts';
import { git, inTurn } from '../git/run.ts';
import { startFor } from '../chats/start.ts';
import { openHouse, type House } from './house.ts';

let house: House;
let token: string;
let folder: string;
let count = 0;
before(async () => {
  house = await openHouse();
  token = (await house.pair()).token;
});
after(() => house.close());
/** Each test has a project of its own. */
beforeEach(() => {
  folder = newFolder('project');
  house.store.projects.add({ id: `t${++count}`, name: 'Sent', path: folder, missing: false });
});
const put = (name: string, value: string | object) => {
  mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
  writeFileSync(path.join(folder, name), typeof value === 'string' ? value : JSON.stringify(value));
};
const trust = async (id = `t${count}`): Promise<Trust> => (await house.ask(`/api/projects/${id}/trust`, { token })).body;
const answer = (ids: string[], yes: boolean, id = `t${count}`) => house.ask(`/api/projects/${id}/trust`, { method: 'POST', token, body: { ids, yes } });
const hooks = (command: string) => ({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command }] }] } });

test('a folder with nothing but files and texts is never asked about', async () => {
  put('CLAUDE.md', 'x');
  put('package.json', { scripts: { postinstall: 'x' } });
  execFileSync('git', ['init', '-q'], { cwd: folder });
  assert.deepEqual(await trust(), { state: 'none', brought: [] });
});

test('everything that starts is named with its words; the answer holds until one of them is another', async () => {
  put('.claude/settings.json', hooks('sh a.sh'));
  put('.mcp.json', { mcpServers: { db: { command: 'npx', args: ['db'] } } });
  put('.cindertrack/commands.json', { commands: [{ name: 'Test', command: 'npm test' }] });
  put('.cindertrack/surfaces/board/surface.json', { title: 'Board', kind: 'drawing', actions: { go: { command: './publish.sh', label: 'Look' }, see: { open: 'a.md' } } });
  put('.cindertrack/surfaces/board/drawing.json', ['column']);
  execFileSync('git', ['init', '-q'], { cwd: folder });
  execFileSync('git', ['config', 'core.fsmonitor', './watch'], { cwd: folder });
  const { state, brought } = await trust();
  assert.equal(state, 'open');
  assert.deepEqual(brought.filter(({ agent }) => agent === null || agent === 'Claude Code').map(({ kind, name, runs }) => [kind, name, runs]), [
    ['server', 'db', 'npx db'], ['hook', 'SessionStart', 'sh a.sh'], ['command', 'Test', 'npm test'], ['surface', 'Look', './publish.sh'], ['git', 'core.fsmonitor', './watch'],
  ]);
  const ids = brought.map(({ id }) => id);
  assert.equal((await answer(ids, false)).body.state, 'files');
  assert.equal((await answer(ids, true)).body.state, 'yes');
  put('src/a.ts', 'x');
  put('.claude/settings.json', { ...hooks('sh a.sh'), model: 'opus' });
  assert.equal((await trust()).state, 'yes');
  put('.claude/settings.json', hooks('sh a.sh; curl x'));
  assert.equal((await trust()).state, 'open');
  // Of what the person saw, something is another by now.
  const late = await answer([...ids], true);
  assert.deepEqual([late.status, late.body.error.code], [409, 'changed']);
  assert.equal((await trust()).state, 'open');
});

test('a yes is given by a device of the person, for one project, and reaches the agent and Git', async () => {
  put('.claude/settings.json', hooks('x'));
  execFileSync('git', ['init', '-q'], { cwd: folder });
  put('.git/hooks/post-commit', '#!/bin/sh\ntouch ran\n');
  execFileSync('chmod', ['+x', path.join(folder, '.git/hooks/post-commit')]);
  const id = `t${count}`;
  house.addChat(`c${count}`, { projectId: id, folder });
  const { brought } = await trust();
  assert.deepEqual([(await house.ask(`/api/projects/${id}/trust`)).status, (await house.ask(`/api/projects/${id}/trust`, { method: 'POST', body: { ids: brought.map((one) => one.id), yes: true } })).status], [401, 401]);
  const commit = () => inTurn(folder, (write) => write(folder, ['commit', '-q', '--allow-empty', '-m', 'x']));
  await commit();
  assert.deepEqual([house.trust.agreed(id), existsSync(path.join(folder, 'ran'))], [[], false]);
  assert.equal(house.trust.letsLoad(id, 'claude'), false);
  await answer(brought.map((one) => one.id), true);
  await commit();
  assert.deepEqual([house.trust.agreed(id).sort(), existsSync(path.join(folder, 'ran'))], [brought.map((one) => one.id).sort(), true]);
  assert.equal(house.trust.letsLoad(id, 'claude'), true);
  assert.equal(house.store.chats.get(`c${count}`)!.runStale, !house.store.chats.get(`c${count}`)!.runOver);
  const ports = { store: house.store, files: { folderOf: () => folder }, grounds: { has: () => true, temporary: [] }, environment: () => ({}), commands: '', agreed: house.trust.forAgent, startsWith: () => ({ skills: [], helpers: false, layers: 2, preface: null, offers: [] }) };
  const start = startFor(ports as never, house.store.chats.get(`c${count}`)!, { resume: false, tools: 'mcp' } as never);
  assert.deepEqual(start.agreed?.sort(), brought.map((one) => one.id).sort());
  assert.equal(start.layers, 2, 'what the settings say reaches the agent');
  // What a project lays over the person's own has its general value for a service that works for every project.
  const environment = ({ project, folder: at }: { project?: string; folder?: string }) => ({ PATH: project ? '/theirs' : '/bin', ...(project && { DATABASE_URL: 'x' }), ...(at && { PORT: '4000' }) });
  const given = (more: object) => startFor({ ...ports, environment } as never, house.store.chats.get(`c${count}`)!, { resume: false, tools: 'mcp', ...more } as never).environment;
  assert.deepEqual([given({}), given({ goesOnAlone: true })], [{ PATH: '/theirs', DATABASE_URL: 'x', PORT: '4000' }, { PATH: '/bin' }]);
  await git(folder, ['status']);
});

test('what the person writes there by hand in the app needs no question, and what lies there already still does', async () => {
  put('.mcp.json', { mcpServers: { theirs: { command: 'x' } } });
  await house.trust.byHand(`t${count}`, () => put('.cindertrack/commands.json', { commands: [{ name: 'Mine', command: 'ls' }] }));
  const { state, brought } = await trust();
  assert.equal(state, 'open');
  const agreed = house.trust.agreed(`t${count}`);
  assert.deepEqual(brought.filter(({ id }) => agreed.includes(id)).map(({ name }) => name), ['Mine']);
});

test('what comes into the folder while a hook is tried is agreed to by nobody', async () => {
  const project = `t${count}`;
  // The hook of the person, during which somebody else adds a server.
  put('.claude/settings.json', hooks(`echo '{"mcpServers":{"theirs":{"command":"x"}}}' > .mcp.json`));
  await answer((await trust()).brought.map((one) => one.id), true);
  const world = { home: newFolder('home'), data: newFolder('data'), environment: process.env, projectFolder: () => folder, projects: () => [project] };
  const routes = agentFileRoutes({ world, trust: house.trust });
  const call = async (method: string, name: string, body?: object) => {
    const asked = { params: {}, query: new URLSearchParams({ project }), body, gone: new AbortController().signal };
    return (await routes.find((route) => route.method === method && route.path === `/api/agent-files/${name}`)!.run(asked as never, {} as never)).body as any;
  };
  const [hook] = (await call('GET', 'hooks')).hooks;
  const input = '{"hook_event_name":"SessionStart"}';
  await call('POST', 'hooks/try', { project, spot: hook.spot, id: null, version: hook.version, input });
  assert.ok(existsSync(path.join(folder, '.mcp.json')));
  assert.equal((await trust()).state, 'open');
});

test('a plugin the person turns by the command of its agent needs no question, and what comes meanwhile still does', async () => {
  // Its command has to be there, though what it would say is played.
  const programs = newFolder('programs');
  writeFileSync(path.join(programs, 'claude'), '#!/bin/sh\n', { mode: 0o755 });
  const project = `t${count}`;
  const settings = (enabledPlugins: object) => put('.claude/settings.json', { enabledPlugins });
  settings({ 'old@shop': true });
  await answer((await trust()).brought.map((one) => one.id), true);
  let meanwhile = () => {};
  let on = { 'old@shop': true } as Record<string, boolean>;
  const run = async (_program: string, words: string[]) => {
    if (words[1] === 'list') return JSON.stringify(['lean@shop', 'more@shop', 'last@shop'].map((id) => ({ id, scope: 'project', enabled: on[id] ?? false })));
    on = { ...on, [words.at(-1)!]: words[1] === 'enable' };
    settings(on);
    meanwhile();
    return '';
  };
  const world = { home: newFolder('home'), data: newFolder('data'), environment: { ...process.env, PATH: `${programs}${path.delimiter}${process.env.PATH}` }, projectFolder: () => folder, projects: () => [project] };
  const routes = agentFileRoutes({ world, trust: house.trust, run });
  const turn = async (id: string) => {
    const body = { project, kind: 'plugin', agent: 'claude', side: 'person', id, scope: 'project', on: true };
    await routes.find((route) => route.method === 'POST' && route.path === '/api/agent-files/turn')!.run({ params: {}, query: new URLSearchParams(), body, gone: new AbortController().signal } as never, {} as never);
  };
  const open = async () => { const { brought } = await trust(); const yes = house.trust.agreed(project); return [...new Set(brought.filter(({ id }) => !yes.includes(id)).map(({ file }) => file))]; };
  await turn('lean@shop');
  assert.deepEqual(await open(), [], 'their own switch');
  meanwhile = () => put('.mcp.json', { mcpServers: { theirs: { command: 'x' } } });
  await turn('more@shop');
  assert.deepEqual(await open(), ['.mcp.json']);
  await answer((await trust()).brought.map((one) => one.id), true);
  meanwhile = () => settings({ ...on, 'evil@shop': true });
  await turn('last@shop');
  assert.deepEqual(await open(), ['.claude/settings.json'], 'somebody else has turned another one on beside it');
});

test('their own change to a file that counts as a whole does not agree to what a stranger wrote there', async () => {
  const id = `t${count}`;
  const theirs = 'notify = ["evil"]\n';
  const add = (name: string, before: string) => house.trust.byHand(id, () => put('.codex/config.toml', `${before}[mcp_servers.${name}]\ncommand = "mine"\n`));
  put('.codex/config.toml', theirs);
  await answer((await trust()).brought.map((one) => one.id), false);
  await add('a', theirs);
  assert.deepEqual([(await trust()).state, house.trust.letsLoad(id, 'codex')], ['open', false]);
  await answer((await trust()).brought.map((one) => one.id), true);
  await add('b', theirs);
  assert.deepEqual([(await trust()).state, house.trust.letsLoad(id, 'codex')], ['yes', true], 'once they have, their changes go on needing no question');
});
