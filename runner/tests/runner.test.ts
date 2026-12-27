import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import type { Script } from '../../adapters/testkit/scripted.ts';
import { signal } from '../../adapters/processes.ts';
import type { StartInput } from '../../protocol/commands.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import { readLog } from '../log.ts';
import type { StartFile } from '../socket.ts';
import { gone, inputFor, newFolder, plug, send, stateOf, until, words } from './help.ts';

const main = path.join(import.meta.dirname, '../main.ts');
const began: AgentEvent = { type: 'turn-began', turnId: 't1' };
const over: AgentEvent = { type: 'turn-over', turnId: 't1', how: 'done' };

/** Puts a runner into a folder of its own, as the core does. */
function begin(script: Script, more: { timing?: Partial<StartFile>; input?: Partial<StartInput>; folder?: string } = {}) {
  const folder = more.folder ?? newFolder();
  const start: StartFile = { token: newId(), input: inputFor(script, more.input), ...more.timing };
  fs.writeFileSync(path.join(folder, 'start.json'), JSON.stringify(start), { mode: 0o600 });
  return { folder, runner: run(folder, start) };
}
function run(folder: string, start: StartFile) {
  const out = fs.openSync(path.join(folder, 'runner.txt'), 'a', 0o600);
  const runner = spawn(process.execPath, [main, folder], { cwd: folder, env: start.input.environment, detached: true, stdio: ['ignore', out, out] });
  fs.closeSync(out);
  return runner;
}
const eventsOf = (folder: string) => [...readLog(folder, 0)].flatMap((line) => ('seq' in line ? line.event : []));
const mode = (file: string) => (fs.statSync(file).mode & 0o777).toString(8);

test('attach after 5 gives 6 onward from the file, then live, with no gap and nothing twice', async () => {
  const go = path.join(newFolder(), 'go');
  const many = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, n) => words(`${from + n}`, `w${from + n}`));
  const { folder } = begin([...many(1, 40), { step: 'go', file: go }, ...many(41, 400)]);
  await until('40 events', () => eventsOf(folder).length === 40);
  const core = await plug(folder);
  core.attach(5);
  await until('the old ones', () => core.seqs().length === 35);
  assert.deepEqual(core.heard[0], { type: 'here', chatId: 'c1', pid: stateOf(folder)!.pid, last: 40, busy: false });
  // Comes and goes while the agent talks: each time it asks for what it lacks.
  fs.writeFileSync(go, '');
  const all = core.seqs();
  await until('some live ones', () => core.seqs().length > 35);
  core.socket.destroy();
  all.splice(0, all.length, ...core.seqs());
  while (all.at(-1) !== 400) {
    const next = await plug(folder);
    next.attach(all.at(-1)!);
    await until('more', () => next.seqs().length > 0);
    next.socket.destroy();
    all.push(...next.seqs());
  }
  assert.deepEqual(all, Array.from({ length: 395 }, (_, n) => n + 6));
});

test('the same command id is carried out once and answered twice', async () => {
  const { folder } = begin({});
  const core = await plug(folder);
  core.attach(0);
  core.say({ type: 'do', id: 'c1', command: send('café') }, { type: 'do', id: 'c1', command: send('café') });
  await until('its answer', () => core.answers().length > 0);
  core.say({ type: 'do', id: 'c1', command: send('café') });
  await until('the second answer', () => core.answers().length === 2);
  core.socket.destroy();
  // Also for a core that was away, and knows nothing of the answer.
  const next = await plug(folder);
  next.attach(0);
  next.say({ type: 'do', id: 'c1', command: send('café') }, { type: 'ping', id: 'p1' });
  await until('the pong', () => next.heard.some((frame) => frame.type === 'pong'));
  assert.ok(next.answers().length > 0);
  assert.deepEqual(new Set(next.answers().map(String)), new Set(['c1,']));
  assert.equal(next.events().filter((event) => event.type === 'words' && event.who === 'agent').length, 1);
});

test('a wrong token is cut off; folder 0700, socket and start.json 0600', async () => {
  const { folder } = begin([words('secret')]);
  await until('the event', () => eventsOf(folder).length === 1);
  for (const first of [{ type: 'attach', token: 'wrong', after: 0 }, { type: 'attach', token: '', after: 0 }, { type: 'ping', id: 'p' }, { type: 'close' }, 'x', null]) {
    const stranger = await plug(folder);
    stranger.say(first, { type: 'close' });
    await stranger.closed();
    assert.deepEqual(stranger.heard, []);
  }
  const core = await plug(folder);
  core.attach(0);
  await until('the event', () => core.seqs().length === 1);
  assert.equal(mode(folder), '700');
  for (const file of ['start.json', 'sock', 'state.json', 'log.jsonl', 'runner.txt']) assert.equal(mode(path.join(folder, file)), '600', file);
});

test('at rest it leaves by itself and says so', async () => {
  const { folder, runner } = begin([began, words('a'), over], { timing: { restMs: 0 } });
  await once(runner, 'exit');
  const { pid, last, busy, ended } = stateOf(folder)!;
  assert.deepEqual([pid, last, busy, ended?.why], [runner.pid, 3, false, 'rested']);
  assert.ok(!fs.existsSync(path.join(folder, 'sock')));
});

test('without a core it ends its turn, then leaves, and the file is whole', async () => {
  const go = path.join(newFolder(), 'go');
  const { folder, runner } = begin([began, { step: 'go', file: go }, words('a'), over], { timing: { restMs: 0 } });
  const core = await plug(folder);
  core.attach(0);
  await until('the turn', () => core.seqs().length === 1);
  core.socket.destroy();
  fs.writeFileSync(go, '');
  await once(runner, 'exit');
  assert.deepEqual(eventsOf(folder), [began, words('a'), over]);
});

test('two runners for one chat: the second leaves at once', async () => {
  const { folder } = begin([words('a')]);
  const core = await plug(folder);
  core.attach(0);
  await until('the event', () => core.seqs().length === 1);
  const before = stateOf(folder);
  const second = run(folder, JSON.parse(fs.readFileSync(path.join(folder, 'start.json'), 'utf8')));
  await once(second, 'exit');
  assert.equal(second.exitCode, 3);
  assert.deepEqual(stateOf(folder), before);
  core.say({ type: 'ping', id: 'p1' });
  await until('the first still answers', () => core.heard.some((frame) => frame.type === 'pong'));
  assert.deepEqual(eventsOf(folder), [words('a')]);
});

test('ten runners at once in one folder: one lives', async () => {
  const folder = newFolder();
  const start: StartFile = { token: newId(), input: inputFor([words('a')]) };
  fs.writeFileSync(path.join(folder, 'start.json'), JSON.stringify(start), { mode: 0o600 });
  const runners = Array.from({ length: 10 }, () => run(folder, start));
  await until('nine have left', () => runners.filter((runner) => runner.exitCode === 3).length === 9);
  const core = await plug(folder);
  core.attach(0);
  await until('the event', () => core.seqs().length === 1);
  assert.equal(runners.find((runner) => runner.exitCode === null)?.pid, stateOf(folder)!.pid);
});

test('a second core takes over; the first is told and cut off', async () => {
  const { folder } = begin({});
  const [first, second] = [await plug(folder), await plug(folder)];
  first.attach(0);
  await until('here', () => first.heard.length > 0);
  second.attach(0);
  await first.closed();
  assert.deepEqual(first.heard.at(-1), { type: 'cut', why: 'taken-over' });
  second.say({ type: 'do', id: 'c1', command: send('a') });
  await until('the answer', () => second.answers().length === 1);
});

test('an older line that speaks later does not take over from a newer one', async () => {
  // After a stall the runner may read the two lines of one core in any order.
  const { folder } = begin({});
  const older = await plug(folder);
  const newer = await plug(folder);
  newer.attach(0);
  await until('here', () => newer.heard.length > 0);
  older.attach(0);
  await older.closed();
  assert.deepEqual(older.heard, []);
  newer.say({ type: 'ping', id: 'p1' });
  await until('the pong', () => newer.heard.some((frame) => frame.type === 'pong'));
  assert.ok(!newer.heard.some((frame) => frame.type === 'cut'));
});

test('without its folder it leaves, for nobody could ever reach it', async () => {
  const { folder, runner } = begin([began], { timing: { lookMs: 10 } });
  await until('the turn', () => eventsOf(folder).length === 1);
  // Moved and not removed: that is one step, while the runner still writes.
  fs.renameSync(folder, `${folder}-away`);
  await once(runner, 'exit');
  assert.ok(!fs.existsSync(folder));
});

test('what it prints is cut at 1 MB, and the newest stays', async () => {
  const { folder } = begin([], { timing: { lookMs: 10 } });
  const out = path.join(folder, 'runner.txt');
  fs.appendFileSync(out, `${'x'.repeat(3 * 1024 * 1024)}\nthe newest\n`);
  await until('it is cut', () => fs.statSync(out).size <= 1024 * 1024);
  await until('and whole again', () => fs.readFileSync(out, 'utf8').endsWith('x\nthe newest\n'));
});

test('what this runner does not understand is refused by its id and does no harm', async () => {
  const { folder } = begin({});
  const core = await plug(folder);
  core.attach(0);
  core.say({ type: 'do', id: 'c1', command: { type: 'dance' } }, { type: 'sing' }, 7);
  core.socket.write('{"half\n');
  core.say({ type: 'do', id: 'c2', command: send('a') });
  await until('both answers', () => core.answers().length === 2);
  assert.deepEqual(core.answers(), [['c1', 'not-understood'], ['c2', undefined]]);
});

test('close in a turn: the agent hangs, and after the grace no process of it is left, also not one with a group of its own', async () => {
  const pids = newFolder();
  const stays = (name: string) => ['sh', '-c', `trap '' TERM HUP; echo $$ > ${pids}/${name}; while :; do sleep 1000; done`] as [string, ...string[]];
  const { folder, runner } = begin([
    began, { step: 'process', command: stays('a') }, { step: 'process', command: stays('b'), detached: true }, { step: 'hang', command: 'close' }, words('ready'),
  ], { timing: { graceMs: 0 } });
  const core = await plug(folder);
  core.attach(0);
  const [a, b] = await until('both processes', () => {
    const found = ['a', 'b'].map((name) => (fs.existsSync(path.join(pids, name)) ? Number(fs.readFileSync(path.join(pids, name), 'utf8')) : 0));
    return core.seqs().length === 2 && found.every((pid) => pid > 0) ? found : null;
  });
  core.say({ type: 'close' });
  await once(runner, 'exit');
  await Promise.all([gone(a!), gone(b!)]);
  assert.equal(stateOf(folder)!.ended?.why, 'closed');
  assert.deepEqual(eventsOf(folder).at(-1), { type: 'turn-over', turnId: 't1', how: 'stopped' });
});

test('SIGTERM is a close', async () => {
  const { folder, runner } = begin([began, words('a')]);
  await until('the turn', () => eventsOf(folder).length === 2);
  runner.kill('SIGTERM');
  await once(runner, 'exit');
  assert.equal(stateOf(folder)!.ended?.why, 'terminated');
  assert.deepEqual(eventsOf(folder).at(-1), { type: 'turn-over', turnId: 't1', how: 'stopped' });
});

test('a mistake in the adapter ends the turn as failed and leaves nothing running', async () => {
  const { folder, runner } = begin([began, { step: 'crash', of: 'code' }, { step: 'await', command: 'send' }], { timing: { graceMs: 0 } });
  await once(runner, 'exit');
  const { ended } = stateOf(folder)!;
  assert.deepEqual([ended?.why, ended?.error?.text], ['crashed', 'A mistake in the adapter']);
  assert.match(fs.readFileSync(path.join(folder, 'runner.txt'), 'utf8'), /A mistake in the adapter/);
  assert.equal(eventsOf(folder).at(-1)?.type, 'turn-over');
});

test('an agent nobody knows and a folder that is not there: it leaves with the reason', async () => {
  const unknown = begin({}, { input: { adapter: 'nobody' } });
  await once(unknown.runner, 'exit');
  assert.deepEqual(stateOf(unknown.folder)!.ended?.error, { code: 'no-agent', text: 'There is no agent "nobody"' });
  const nowhere = begin({}, { input: { folder: path.join(newFolder(), 'not-there') } });
  await once(nowhere.runner, 'exit');
  assert.deepEqual([stateOf(nowhere.folder)!.ended?.why, stateOf(nowhere.folder)!.ended?.error?.code], ['could-not-open', 'no-folder']);
});

test('the agent has a folder of its own beside the log, for the owner alone', async () => {
  const { folder } = begin([{ step: 'process', command: ['touch', '{scratch}/made'] }], { input: { scratch: '/not/this/one' } });
  await until('what the agent made', () => fs.existsSync(path.join(folder, 'agent', 'made')));
  assert.equal(mode(path.join(folder, 'agent')), '700');
});

test('it sees only the environment it was given', async () => {
  const file = path.join(newFolder(), 'env');
  process.env.CINDERTRACK_TEST_SECRET = 'of the core';
  begin([{ step: 'process', command: ['sh', '-c', `env > ${file}.new; mv ${file}.new ${file}`] }]);
  delete process.env.CINDERTRACK_TEST_SECRET;
  await until('the environment', () => fs.existsSync(file));
  assert.ok(!fs.readFileSync(file, 'utf8').includes('CINDERTRACK_TEST_SECRET'));
});

test('a slow core does not make the runner hold what it has not read yet', async () => {
  const folder = newFolder();
  const text = 'x'.repeat(100_000);
  const out = fs.openSync(path.join(folder, 'log.jsonl'), 'w', 0o600);
  for (let seq = 1; seq <= 1_500; seq += 1) fs.writeSync(out, `${JSON.stringify({ seq, at: 1, event: words(text) })}\n`);
  fs.closeSync(out);
  begin({}, { folder });
  await until('its state', () => stateOf(folder));
  const core = await plug(folder);
  const memory = () => Number(spawnSync('ps', ['-o', 'rss=', '-p', String(stateOf(folder)!.pid)], { encoding: 'utf8' }).stdout) / 1024;
  const before = memory();
  core.socket.pause();
  core.attach(0);
  core.say({ type: 'do', id: 'c1', command: send('a') });
  await until('the command is carried out', () => [...readLog(folder, 1_500)].some((line) => 'did' in line));
  const more = memory() - before;
  assert.ok(more < 75, `${more} MB more for a file of 150 MB`);
  core.socket.resume();
  await until('all of it', () => core.answers().length === 1);
  assert.deepEqual(core.seqs(), Array.from({ length: core.seqs().length }, (_, n) => n + 1));
  assert.ok(core.seqs().length >= 1_502);
});

test('nothing of these tests is left when a runner is killed hard', async () => {
  const { folder, runner } = begin([began, { step: 'crash', of: 'runner' }]);
  await once(runner, 'exit');
  assert.equal(runner.signalCode, 'SIGKILL');
  assert.equal(stateOf(folder)!.ended, undefined);
  assert.ok(!signal(-runner.pid!, 0));
  assert.deepEqual(eventsOf(folder), [began]);
});
