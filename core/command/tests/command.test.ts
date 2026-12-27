import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test, type TestContext } from 'node:test';
import { scriptedEnvironment, type Script, type Step } from '../../../adapters/testkit/scripted.ts';
import { processesBelow, signal } from '../../../adapters/processes.ts';
import { newId } from '../../../protocol/ids.ts';
import { callTool, endRunners, options, until } from '../../chats/tests/world.ts';
import { isHeld } from '../../hold.ts';
import { goesOn } from '../../living.ts';
import { openStore } from '../../store/open.ts';

const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-command-')));
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

/** A data folder as people have them: with a space and letters beyond ASCII. Its last chat is of the scripted agent, so no real one is ever begun. */
function place(t: TestContext, script: Script = {}, top = root) {
  const folder = path.join(top, newId());
  const [home, work] = [path.join(folder, 'My café data'), path.join(folder, 'Café one')];
  mkdirSync(home, { recursive: true, mode: 0o700 });
  mkdirSync(path.join(work, 'inside'), { recursive: true });
  const store = openStore(path.join(home, 'cindertrack.db'));
  store.projects.add({ id: 'p', name: 'Café one', path: work, missing: false });
  store.chats.add({ id: newId(), projectId: 'p', title: 'Before', adapter: 'scripted', options, folder: work, createdAt: 1 });
  store.close();
  const env = { ...scriptedEnvironment(path.join(folder, 'script.json'), script), HOME: folder, CINDERTRACK_HOME: home, CINDERTRACK_PORT: '0' };
  const cores: ChildProcess[] = [];
  t.after(async () => {
    for (const core of cores) if (core.exitCode === null && core.signalCode === null) { core.kill('SIGKILL'); await once(core, 'exit'); }
    endRunners(home);
  });

  function run(...words: string[]) {
    const child = spawn(process.execPath, [path.join(import.meta.dirname, '../../command.ts'), ...words], { cwd: path.join(work, 'inside'), env, stdio: ['ignore', 'pipe', 'pipe'] });
    let [out, trouble] = ['', ''];
    child.stdout.on('data', (data) => (out += data));
    child.stderr.on('data', (data) => (trouble += data));
    const over = once(child, 'close').then(([code]) => ({ code, out, trouble, json: () => JSON.parse(out) }));
    return { child, over, out: () => out };
  }
  return {
    home, work,
    run: (...words: string[]) => run(...words).over,
    begin: (...words: string[]) => run(...words),
    async start() {
      const core = run('start', '--json');
      cores.push(core.child);
      await until('the core listens', () => core.out().includes('\n') || core.child.exitCode !== null);
      return { ...core, facts: JSON.parse(core.out()) as { address: string; pid: number } };
    },
  };
}

/** A turn that goes on until the test makes the file `go`. */
const long = (go: string): Step[] => [{ type: 'turn-began', turnId: 'turn-{n}' }, { step: 'person' }, { step: 'go', file: go }, { type: 'turn-over', turnId: 'turn-{n}', how: 'done' }];

test('status and stop where nothing runs, also beside what a crashed core left', async (t) => {
  const { home, run, start } = place(t);
  const nothing = await run('status');
  assert.deepEqual([nothing.code, nothing.out], [1, `Not running. Data in ${home}\n`]);
  const { child } = await start();
  child.kill('SIGKILL');
  await once(child, 'exit');
  assert.ok(existsSync(path.join(home, 'door.json')), 'the note is still there');
  assert.deepEqual((await run('status', '--json')).json(), { running: false, home });
  assert.deepEqual((await run('stop', '--json')).json(), { running: false, stopped: false, home });
  const pair = await run('pair');
  assert.equal(pair.code, 1);
  assert.match(pair.trouble, /No CinderTrack runs.*node cindertrack\.mjs start/);
});

test('stop never touches another process that has the port or the number of an old core', async (t) => {
  const { home, run } = place(t);
  let asked = 0;
  const stranger = createServer((_, response) => { asked++; response.end('{"name":"cindertrack"}'); }).listen(0, '127.0.0.1');
  t.after(() => stranger.close());
  await once(stranger, 'listening');
  const address = `http://127.0.0.1:${(stranger.address() as AddressInfo).port}`;
  writeFileSync(path.join(home, 'door.json'), JSON.stringify({ address, secret: 'x' }));
  writeFileSync(path.join(home, 'core.json'), JSON.stringify({ pid: process.pid, address }));
  writeFileSync(path.join(home, 'core.lock'), '');
  assert.equal((await run('stop', '--json')).json().stopped, false);
  assert.equal(asked, 0);
});

test('stop ends the core of its folder in the middle of an answer; the agent goes on, and the next core has what it said', async (t) => {
  const go = path.join(root, newId());
  const { home, run, start, begin } = place(t, long(go));
  const { child, facts } = await start();
  const { goalId } = (await run('goal', 'A long job', '--json')).json();
  const works = async () => (await run('status', '--json')).json();
  let now = await works();
  while (now.working.length === 0) now = await works();
  assert.deepEqual([now.pid, now.address, now.working.map(({ project }: { project: string }) => project)], [facts.pid, facts.address, ['Café one']]);
  assert.match((await run('status')).out, /At work \(1\)\n {2}A long job · Café one/);

  const stopped = await run('stop');
  assert.match(stopped.out, /has ended\. 1 agent still works and goes on/);
  assert.equal(isHeld(home), false);
  if (child.exitCode === null) await once(child, 'exit');
  assert.equal(child.exitCode, 0);
  writeFileSync(go, '');
  const waits = begin('goal', '--json');
  assert.equal((await waits.over).code, 1, 'a goal needs a wish');
  await start();
  const store = openStore(path.join(home, 'cindertrack.db'));
  t.after(() => store.close());
  const { leadChatId } = store.goals.get(goalId)!;
  await until('the turn is over in the rows', () => store.olderRows(leadChatId, Number.MAX_SAFE_INTEGER, 50).items.some((row) => row.kind === 'turn' && row.body.how === 'done'));
});

test('two starts at once: one core, and the other says where it is', async (t) => {
  const { begin, run } = place(t);
  const both = [begin('start'), begin('start')];
  t.after(() => both.forEach(({ child }) => child.kill('SIGKILL')));
  const { code, trouble } = await Promise.race(both.map(({ over }) => over));
  assert.equal(code, 1);
  assert.match(trouble, /already works with the data in .*: process \d+, at http/);
  assert.equal((await run('stop', '--json')).json().stopped, true);
});

test('goal --wait ends with 0 when it is ready, 2 when it asks, 1 when it failed', async (t) => {
  const turn = 'turn-{n}';
  const { home, run, start, begin } = place(t, {
    'gets there': [{ type: 'turn-began', turnId: turn }, { step: 'person' }, { step: 'await', command: 'answer' }],
    fails: [{ type: 'turn-began', turnId: turn }, { step: 'person' }, { type: 'turn-over', turnId: turn, how: 'failed', error: { code: 'other', text: 'No more paper' } }],
    asks: [
      { type: 'turn-began', turnId: turn }, { step: 'person' },
      { type: 'ask', askId: 'ask-{n}', ask: { kind: 'question', questions: [{ id: 'q', text: 'Which colour?', options: [], many: false, free: true }] } },
      { step: 'await', command: 'answer' },
    ],
  });
  await start();
  const failed = await run('goal', 'fails', '--wait');
  assert.deepEqual([failed.code, failed.trouble], [1, 'It did not get there: No more paper\n']);
  const asks = await run('goal', 'asks', '--wait', '--level', 'thorough', '--json');
  assert.equal(asks.code, 2);
  const { state, text, goalId, project } = asks.json();
  assert.deepEqual([state, text, project], ['asks', 'Which colour?', 'Café one']);
  // The one that failed waits for the person as well, once nothing more has come of it for a moment.
  assert.ok((await run('status', '--json')).json().waiting.some(({ what, text }: any) => what === 'asks' && text === 'Which colour?'));

  const store = openStore(path.join(home, 'cindertrack.db'));
  t.after(() => store.close());
  const chatId = store.goals.get(goalId)!.leadChatId;
  assert.equal((store.settings.get(chatId, 'way') as { level: string }).level, 'thorough');
  assert.equal(store.chats.get(chatId)!.adapter, 'scripted');
  // The agent did not open the goal: it is told beside the message, which stays as the person wrote it.
  assert.match(store.chats.get(chatId)!.start!.preface!, /A goal is open/);
  assert.equal(store.chats.get(chatId)!.title, 'asks');
  const ready = begin('goal', 'gets there', '--wait', '--json');
  const its = await until('the goal is open', () => store.goals.list().find(({ title }) => title === 'gets there'));
  await callTool(home, its.id, 'goal_prove', { kind: 'missing', text: 'Nothing here can be tested' });
  await callTool(home, its.id, 'goal_ready');
  assert.deepEqual([(await ready.over).code, (await ready.over).json().state], [0, 'ready']);
  const quiet = await run('goal', 'says nothing of it', '--wait');
  assert.deepEqual([quiet.code, quiet.trouble], [1, 'It did not get there: The agent ended its turn without saying that the goal is ready.\n']);

  assert.match((await run('goal', 'x', '--level', 'own')).trouble, /level/);
  assert.match((await run('goal', 'x', '--project', path.join(root, 'nowhere'))).trouble, /nowhere/);
});

test('stop says what goes on without it, stop --all ends that too, and remove deletes nothing', async (t) => {
  const asks: Step[] = [{ type: 'turn-began', turnId: 'turn-{n}' }, { step: 'person' }, { type: 'ask', askId: 'a{n}', ask: { kind: 'permission', act: { kind: 'run', command: 'npm publish' }, fields: [], choices: [{ id: 'y', allows: true, lasts: 'once' }, { id: 'n', allows: false, lasts: 'once' }] } }, { step: 'await', command: 'answer' }];
  // The socket of the terminals takes a short path only.
  const near = realpathSync(mkdtempSync('/tmp/ct-stop-'));
  t.after(() => rmSync(near, { recursive: true, force: true }));
  const { home, run, start } = place(t, { '*': asks }, near);
  const { facts } = await start();
  const { code } = (await run('pair', '--json')).json();
  const post = async (where: string, body: object, token?: string) =>
    (await fetch(facts.address + where, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) })).json();
  const { token } = await post('/api/pair', { code, name: 'phone' });
  await post('/api/shells', { projectId: null }, token);
  await run('goal', 'Ask, then do it');
  const waits = async () => (await run('status', '--json')).json().waiting.length === 1;
  while (!(await waits()));
  const stopped = await run('stop');
  assert.match(stopped.out, /has ended\. 1 agent waits for your answer, until the next start\. 1 terminal stays open\.\nTo end that too: node cindertrack\.mjs stop --all/);
  const living = goesOn(home);
  assert.deepEqual([living.runners.length, living.keepers.length, living.terminals], [1, 1, 1]);
  const below = living.keepers.flatMap(({ pid }) => processesBelow(pid));
  assert.ok(below.length > 0, 'the shell itself');
  assert.match((await run('stop')).out, /^No CinderTrack runs[^]*1 agent still works[^]*1 terminal stays open/, 'also once the core is gone');

  assert.match((await run('stop', '--all')).out, /Ended with it: 1 agent and 1 terminal\./);
  assert.deepEqual([...below, ...living.runners.map(({ pid }) => pid), ...living.keepers.map(({ pid }) => pid)].filter((pid) => signal(pid, 0)), []);
  assert.match((await run('stop', '--all')).out, /Nothing else ran\./);

  await start();
  const removed = await run('remove');
  assert.equal(removed.code, 0, removed.trouble);
  assert.match(removed.out, /Nothing of CinderTrack runs any more\.[^]*Nothing was deleted[^]*rm -rf '/);
  assert.ok(removed.out.includes(`rm -rf '${home}'`));
  assert.ok(existsSync(path.join(home, 'cindertrack.db')));
  assert.equal(isHeld(home), false);
});

test('pair signs one device in; only this computer may end the core', async (t) => {
  const { run, start } = place(t);
  const { facts } = await start();
  const { code, link } = (await run('pair', '--json')).json();
  assert.equal(link, `${facts.address}/#in=${code}`);
  // No picture of an address that a phone would look for in itself, but what it lacks.
  const { out } = await run('pair');
  assert.match(out, /#in=[^]*Or type[^]*for a browser on this computer\. A phone cannot open it[^]*Devices and people[^]*node cindertrack\.mjs pair again/);
  assert.doesNotMatch(out, /[█▀▄]/);
  const post = (where: string, body: object, token?: string) =>
    fetch(facts.address + where, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) });
  const { token } = await (await post('/api/pair', { code, name: 'phone' })).json();
  assert.equal((await post('/api/end', {}, token)).status, 403);
  assert.equal((await post('/api/end', {})).status, 401);
  assert.equal((await run('status')).code, 0);
});

test('a wrong word is answered with what there is', async (t) => {
  const { run } = place(t);
  const wrong = await run('open');
  assert.deepEqual([wrong.code, wrong.trouble], [1, 'There is no command "open".\n\n']);
  assert.match(wrong.out, /start \[--open\]/);
  assert.equal((await run('--version')).out.trim(), JSON.parse(readFileSync(path.join(import.meta.dirname, '../../../package.json'), 'utf8')).version);
  assert.match((await run('stop', '--now')).trouble, /--now/);
});
