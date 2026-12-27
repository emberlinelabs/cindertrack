// The examples of `docs/api.md`, as they stand there, against a core in a process of its own that is killed in the middle.
import assert from 'node:assert/strict';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { promisify } from 'node:util';

import { scriptedEnvironment, type Step } from '../../../adapters/testkit/scripted.ts';
import { callTool, endRunners, readJson, until } from '../../chats/tests/world.ts';
import { newFolder, newProject, sh } from '../../git/tests/repositories.ts';
import { openStore } from '../../store/open.ts';
import { began, over, person, read, standInForGitHub } from './help.ts';

const guide = readFileSync(path.join(import.meta.dirname, '../../../docs/api.md'), 'utf8');
const blocks = [...guide.matchAll(/^```sh example([^\n]*)\n([\s\S]*?)^```$/gm)].map(([, kind, text]) => ({ kind: kind!.trim(), text: text! }));
const ofGoals = blocks.filter(({ kind }) => kind !== 'chat');
const ofChats = blocks.filter(({ kind }) => kind === 'chat');
const action = guide.match(/^```yaml\n([\s\S]*?)^```$/m)![1]!;
/** What stands under `run: |`. */
const script = action.split(/^ +run: \|\n/m)[1]!.replace(/^ {10}/gm, '');

const bash = async (text: string, env: Record<string, string>, folder: string, signal?: AbortSignal) =>
  (await promisify(execFile)('bash', ['-c', text], { cwd: folder, env: { PATH: process.env.PATH!, ...env }, signal })).stdout;

async function freePort(): Promise<string> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  return String(port);
}

async function openProcess(t: TestContext) {
  standInForGitHub();
  const { folder, server } = newProject({ 'a.txt': 'one\n' }, 'tool');
  const root = newFolder('root');
  const home = path.join(root, 'home');
  mkdirSync(home);
  const store = openStore(path.join(home, 'cindertrack.db'));
  store.projects.add({ id: 'p', name: 'my-project', path: folder, missing: false });
  // The person has worked with the scripted agent so far: no real one is ever begun.
  store.chats.add({ id: 'before', projectId: 'p', title: 'Before', adapter: 'scripted', folder, createdAt: 1, options: { model: null, effort: null, permission: 'ask', fast: false } });
  store.settings.set('all', 'agents', { scripted: { state: 'known', trouble: null, at: Date.now(), installed: true, version: '1', signedIn: true, account: null, toDo: null, models: [] } });
  store.close();
  const turn = (name: string): Step[] => [began, person, { step: 'process', command: ['sh', '-c', 'echo made > new.txt'] }, { step: 'go', file: path.join(root, name) }, over];
  const said = (full: string): Step[] => [began, person, { type: 'words', itemId: 'w{n}', who: 'agent', full }, over];
  const env = {
    ...process.env, ...scriptedEnvironment(path.join(root, 'script.json'), { 'Make the list open in under a second': turn('first'), 'Fix the "list"; $(touch evil)': turn('second'), 'Why does the list load twice?': said('It is asked for twice'), 'Then load it once': said('Done') }),
    CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', PI_CODING_AGENT_DIR: '', PI_CODING_AGENT_SESSION_DIR: '', CINDERTRACK_HOME: home, CINDERTRACK_PORT: await freePort(),
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${server}.insteadOf`, GIT_CONFIG_VALUE_0: 'https://github.com/acme/tool.git',
  };
  const address = `http://127.0.0.1:${env.CINDERTRACK_PORT}`;
  let core: ChildProcess;
  async function start(): Promise<void> {
    core = spawn(process.execPath, [path.join(import.meta.dirname, '../../main.ts')], { env, stdio: ['ignore', 'pipe', 'inherit'] });
    await once(core.stdout!, 'data');
  }
  const kill = async () => {
    core.kill('SIGKILL');
    await once(core, 'exit');
  };
  await start();
  t.after(async () => {
    await kill();
    endRunners(home);
  });
  const post = async (where: string, token: string, body: object) =>
    (await fetch(`${address}${where}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })).json() as Promise<any>;
  const { secret } = readJson<{ secret: string }>(path.join(home, 'door.json'))!;
  const { code } = await post('/api/codes', secret, {});
  const { token } = await post('/api/pair', '', { code, name: 'Phone' });
  const made = await post('/api/keys', token, { name: 'CI', projects: ['p'], repositories: ['acme/tool'], budget: null, endsAt: null });
  const vars = { CINDERTRACK: address, CINDERTRACK_KEY: made.secret as string };

  const tool = (goalId: string, name: string, input?: object) => callTool(home, goalId, name, input);
  return { root, folder, server, address, vars, start, kill, tool, home };
}

test('the examples with curl, one after the other; the core is killed while somebody listens, and the numbers go on', async (t) => {
  const { root, folder, vars, start, kill, tool, address } = await openProcess(t);
  const [beginIt, follow, answer, look, land] = ofGoals;
  assert.deepEqual([ofGoals.length, follow!.kind], [5, 'follow']);
  const { goalId } = JSON.parse(await bash(beginIt!.text, vars, root));
  assert.equal(JSON.parse(await bash(beginIt!.text, vars, root)).goalId, goalId, 'sent again it is the same goal');
  const env = { ...vars, GOAL: goalId };

  const listener = spawn('bash', ['-c', `exec ${follow!.text}`], { env: { PATH: process.env.PATH!, ...env }, stdio: ['ignore', 'pipe', 'ignore'] });
  let heard = '';
  listener.stdout.on('data', (piece) => (heard += piece));
  await tool(goalId, 'goal_ask', { question: 'Sort it by date?', options: ['Yes', 'No'] });
  await until('the question', () => heard.includes('Sort it by date?'));
  const last = [...heard.matchAll(/^id: (\d+)$/gm)].at(-1)![1]!;
  // It may be gone before the core is.
  const isGone = once(listener, 'exit');
  await kill();
  await isGone;
  await start();
  assert.equal(JSON.parse(await bash(answer!.text, env, root)).state, 'working');
  const more = await read(await fetch(`${address}/api/v1/goals/${goalId}/events`, { headers: { authorization: `Bearer ${vars.CINDERTRACK_KEY}`, 'last-event-id': last } }), (told) => told.length > 0);
  assert.deepEqual([more[0]!.id, more[0]!.body.state], [String(Number(last) + 1), 'working']);

  await tool(goalId, 'goal_prove', { kind: 'missing', text: 'It has no tests' });
  await tool(goalId, 'goal_ready');
  writeFileSync(path.join(root, 'first'), '');
  const ready = JSON.parse(await bash(look!.text, env, root));
  assert.deepEqual([ready.state, ready.proofs[0].text], ['ready', 'It has no tests']);
  await bash(land!.text, env, root);
  const all = await read(await fetch(`${address}/api/v1/goals/${goalId}/events`, { headers: { authorization: `Bearer ${vars.CINDERTRACK_KEY}` } }));
  assert.deepEqual([all.at(-1)!.body.state, all.at(-1)!.body.branch], ['done', ready.branch]);
  assert.equal(sh(folder, 'show', 'main:new.txt'), 'made');
});

test('the example for GitHub Actions: the script it holds, from a wish to a pull request', async (t) => {
  const { root, vars, start, kill, tool, home, server } = await openProcess(t);
  assert.ok(script.startsWith('set -euo pipefail') && !script.includes('${{'), 'what was written elsewhere comes in as a variable, never as a part of the script');
  const summary = path.join(root, 'summary.md');
  const env = { ...vars, WISH: 'Fix the "list"; $(touch evil)', GITHUB_REPOSITORY: 'acme/tool', GITHUB_RUN_ID: '7', GITHUB_RUN_ATTEMPT: '1', GITHUB_STEP_SUMMARY: summary };
  const job = bash(script, env, root, t.signal);
  job.catch(() => {});
  const goalId = await until('the goal', () => {
    const db = openStore(path.join(home, 'cindertrack.db'));
    try {
      return db.goals.list()[0]?.id;
    } finally {
      db.close();
    }
  });
  await tool(goalId, 'goal_ask', { question: 'Sort it by date?\n::error::no command', options: ['Yes', 'No'] });
  await kill();
  await start();
  await bash(ofGoals[2]!.text, { ...vars, GOAL: goalId }, root);
  await tool(goalId, 'goal_prove', { kind: 'missing', text: 'It has no tests' });
  await tool(goalId, 'goal_ready');
  writeFileSync(path.join(root, 'second'), '');
  const printed = await job;
  assert.match(printed, /^::notice::Sort it by date\? ::error::no command$/m);
  assert.equal(readFileSync(summary, 'utf8'), 'done https://github.com/acme/tool/pull/7\n');
  assert.ok(!existsSync(path.join(root, 'evil')));
  assert.match(sh(server, 'branch', '--list'), /bugfix\/fix-the-list-touch-evil-/);
});

test('the examples of a chat, one after the other', async (t) => {
  const { root, vars } = await openProcess(t);
  const [beginIt, follow, goOn, stop] = ofChats;
  assert.equal(ofChats.length, 4);
  const { chatId } = JSON.parse(await bash(beginIt!.text, vars, root));
  const env = { ...vars, CHAT: chatId };
  // It ends by itself, when the chat rests.
  assert.match(await bash(follow!.text, env, root), /It is asked for twice[^]*"state":"resting"/);
  await bash(goOn!.text, env, root);
  assert.match(await bash(follow!.text, env, root), /"text":"Done"[^]*"state":"resting"/);
  assert.equal(JSON.parse(await bash(stop!.text, env, root)).state, 'resting');
});
