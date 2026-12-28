import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { signal } from '../../../adapters/processes.ts';
import type { Script, Step } from '../../../adapters/testkit/scripted.ts';
import type { FromRunner, ToolAnswer, ToRunner } from '../../../protocol/commands.ts';
import type { AgentEvent, NumberedEvent } from '../../../protocol/events.ts';
import type { Ended } from '../../../runner/life.ts';
import { readLog } from '../../../runner/log.ts';
import { eachLine, type StartFile } from '../../../runner/socket.ts';
import { gone, inputFor, isLiving, newFolder, plug, send, startOf, stateOf, until, words } from '../../../runner/tests/help.ts';
import { findRunners, forgetRunner, openRunner, startRunner, type Hearing, type RunnerHandle } from '../runner-door.ts';

const began: AgentEvent = { type: 'turn-began', turnId: 't1' };
const over: AgentEvent = { type: 'turn-over', turnId: 't1', how: 'done' };
const code = (wanted: string) => (error: unknown) => (error as { code?: string }).code === wanted;

/** What a core hears of its runner. `handle` is let go at the end of the test; the runner itself ends with the test file. */
function listener(change: Partial<Hearing> = {}) {
  const heard = { numbered: [] as NumberedEvent[], ended: [] as Ended[], takenOver: 0, here: 0 };
  const hearing: Hearing = {
    events: (numbered) => void heard.numbered.push(...numbered),
    here: () => void (heard.here += 1),
    gone: (ended) => void heard.ended.push(ended),
    takenOver: () => void (heard.takenOver += 1),
    ...change,
  };
  return { ...heard, heard, hearing, seqs: () => heard.numbered.map((one) => one.seq), events: () => heard.numbered.map((one) => one.event) };
}
async function begin(t: TestContext, script: Script, timing: Partial<StartFile> = {}, runs = newFolder('run-')) {
  const ear = listener();
  const handle = await startRunner(runs, inputFor(script), ear.hearing, timing);
  t.after(() => handle.letGo());
  return { ...ear, handle, folder: handle.folder, runs };
}
function open(t: TestContext, folder: string, after: number, change: Partial<Hearing> = {}) {
  const ear = listener(change);
  const handle = openRunner(folder, after, ear.hearing);
  t.after(() => handle.letGo());
  return { ...ear, handle };
}
const upTo = (last: number, from = 1) => Array.from({ length: last - from + 1 }, (_, n) => from + n);

/** The same numbers for the same seed: a run that failed can be run again with SEED=… */
function dice(t: TestContext) {
  let state = Number(process.env.SEED ?? Math.floor(Math.random() * 2 ** 31));
  t.diagnostic(`SEED=${state}`);
  return (below: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return Math.floor((state / 0x80000000) * below);
  };
}

test('the runner outlives the process that started it', async (t) => {
  const home = newFolder('home-');
  const go = path.join(home, 'go');
  const input = inputFor([began, words('before'), { step: 'go', file: go }, words('after'), over]);
  fs.writeFileSync(path.join(home, 'work.json'), JSON.stringify({ input, messages: [] }));
  const core = spawn(process.execPath, [path.join(import.meta.dirname, 'small-core.ts'), home], { stdio: ['ignore', 'inherit', 'inherit'] });
  const journal = path.join(home, 'journal.jsonl');
  await until('the first events', () => fs.existsSync(journal) && fs.readFileSync(journal, 'utf8').includes('before'));
  core.kill('SIGKILL');
  await once(core, 'exit');
  const [found] = await findRunners(path.join(home, 'run'));
  assert.deepEqual([found?.living, found?.input], [true, input]);
  fs.writeFileSync(go, '');
  const { seqs, events } = open(t, found!.folder, 2);
  await until('the rest', () => seqs().length === 2);
  assert.deepEqual(events(), [words('after'), over]);
});

test('20 kills of the core at random places: nothing lost, nothing twice, no message sent twice', async (t) => {
  const roll = dice(t);
  const turns = 40;
  const shell: Step = { step: 'process', command: ['sh', '-c', ':'] };
  const work: Record<string, Step[]> = {};
  for (let n = 1; n <= turns; n += 1) {
    work[`m${n}`] = [
      { type: 'turn-began', turnId: 't{n}' }, { step: 'person' }, shell, { type: 'words', itemId: 'w{n}', who: 'agent', add: `Zoë ${n} ` }, shell,
      { type: 'words', itemId: 'w{n}', who: 'agent', add: '🌧️' }, { type: 'act', itemId: 'a{n}', act: { kind: 'run', command: 'x' }, state: 'ok' }, shell,
      { type: 'turn-over', turnId: 't{n}', how: 'done' },
    ];
  }
  const home = newFolder('home-');
  const messages = upTo(turns).map((n) => ({ id: `m${n}`, text: `m${n}`, files: [] }));
  fs.writeFileSync(path.join(home, 'work.json'), JSON.stringify({ input: inputFor(work), messages }));
  const journal = path.join(home, 'journal.jsonl');
  const kept = () => (fs.existsSync(journal) ? fs.readFileSync(journal, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);
  const startCore = () => spawn(process.execPath, [path.join(import.meta.dirname, 'small-core.ts'), home], { stdio: ['ignore', 'inherit', 'inherit'] });

  for (let kill = 1; kill <= 20; kill += 1) {
    const core = startCore();
    // Some die before they have done anything, some in the middle of a turn, some between an answer and writing it down.
    const wanted = fs.existsSync(journal) ? fs.statSync(journal).size + roll(1_500) : roll(300);
    const latest = Date.now() + 80 + roll(150);
    await until('its time to die', () => (fs.existsSync(journal) && fs.statSync(journal).size > wanted) || Date.now() > latest);
    core.kill('SIGKILL');
    await once(core, 'exit');
  }
  const core = startCore();
  await until('all messages', () => kept().filter((line) => 'did' in line).length === turns);
  await until('the last turn', () => kept().some((line) => line.event?.type === 'turn-over' && line.event.turnId === `t${turns}`));
  core.kill('SIGKILL');
  await once(core, 'exit');

  // A core killed right after it began a runner leaves one that is not born yet: the next core gives that folder up, for good.
  const runs = fs.readdirSync(path.join(home, 'run')).filter((run) => !fs.existsSync(path.join(home, 'run', run, 'given-up')));
  assert.equal(runs.length, 1, 'one runner from beginning to end');
  const events: NumberedEvent[] = kept().filter((line) => 'seq' in line);
  assert.deepEqual(events.map((one) => one.seq), upTo(events.length));
  assert.deepEqual(events, [...readLog(path.join(home, 'run', runs[0]!), 0)].filter((line) => 'seq' in line));
  const course = events.map(({ event }) => event).filter((event) => event.type !== 'identity');
  const text = (event: AgentEvent) => (event.type === 'words' && event.who === 'agent' ? [event.itemId, event.add] : []);
  assert.equal(course.flatMap(text).filter((part, at) => at % 2).join(''), upTo(turns).map((n) => `Zoë ${n} 🌧️`).join(''));
  assert.deepEqual(course.filter((event) => event.type === 'words' && event.who === 'person').map((event) => 'itemId' in event && event.itemId), messages.map((message) => message.id));
  assert.deepEqual(course.filter((event) => event.type === 'turn-over').map((event) => event.turnId), upTo(turns).map((n) => `t${n}`));
});

test('a dead socket with a living runner is opened again, wherever the line breaks', async (t) => {
  const roll = dice(t);
  const { folder, handle, heard: first } = await begin(t, {});
  await until('here', () => first.here > 0);
  handle.letGo();
  // A second folder leads to the same runner over a relay that breaks after some bytes, in the middle of a line and of a letter.
  const relayed = newFolder('relay-');
  fs.copyFileSync(path.join(folder, 'start.json'), path.join(relayed, 'start.json'));
  fs.copyFileSync(path.join(folder, 'state.json'), path.join(relayed, 'state.json'));
  let broken = 0;
  const relay = net.createServer((outer) => {
    const inner = net.connect(path.join(folder, 'sock'));
    let left = 200 + roll(1_500);
    const end = () => { outer.destroy(); inner.destroy(); };
    for (const socket of [outer, inner]) socket.on('error', () => {}).on('close', end);
    outer.pipe(inner);
    inner.on('data', (data: Buffer) => {
      outer.write(data.subarray(0, left));
      left -= data.length;
      if (left <= 0) { broken += 1; outer.end(); }
    });
  });
  relay.listen(path.join(relayed, 'sock'));
  t.after(() => relay.close());
  const { handle: door, seqs, events, heard } = open(t, relayed, 0);
  await Promise.all(upTo(60).map((n) => door.do(`c${n}`, send(`Zoë’s message ${n} 🌧️`))));
  await until('the last answer', () => events().filter((event) => event.type === 'turn-over').length === 60);
  assert.ok(broken > 5, `the line broke ${broken} times`);
  assert.equal(heard.ended.length, 0);
  assert.deepEqual(seqs(), upTo(seqs().length));
  const said = events().flatMap((event) => (event.type === 'words' && event.who === 'agent' ? event.full : []));
  assert.deepEqual(said, upTo(60).map((n) => `Zoë’s message ${n} 🌧️`));
});

test('a runner that finished while the core was away: its file is read to the end, then it is gone', async (t) => {
  const { folder, runs, handle } = await begin(t, [began, words('a'), over], { restMs: 0 });
  handle.letGo();
  await until('it has left', () => stateOf(folder)?.ended && !isLiving(stateOf(folder)!.pid));
  assert.deepEqual((await findRunners(runs)).map((found) => [found.folder, found.living]), [[folder, false]]);
  const { events, heard, handle: door } = open(t, folder, 1);
  await until('gone', () => heard.ended.length === 1);
  assert.deepEqual(events(), [words('a'), over]);
  assert.equal(heard.ended[0]!.why, 'rested');
  await assert.rejects(door.do('c1', send('x')), code('gone'));
  await door.close();
  forgetRunner(folder);
  assert.deepEqual(await findRunners(runs), []);
});

test('a runner killed hard is lost: what it had written is told, its processes are ended, and each command says what became of it', async (t) => {
  const pidFile = path.join(newFolder(), 'pid');
  const { handle, folder, heard, events } = await begin(t, [
    { type: 'background', items: [] },
    { step: 'process', command: ['sh', '-c', `trap '' HUP; echo $$ > ${pidFile}; while :; do sleep 1000; done`] },
    { step: 'await', command: 'send' }, { step: 'hang', command: 'send' }, words('hangs'),
  ], { graceMs: 100 });
  await handle.do('c1', send('a'));
  const [second, third] = [handle.do('c2', send('b')), handle.do('c3', send('c'))];
  await until('the second is begun', () => [...readLog(folder, 0)].some((line) => 'doing' in line && line.doing === 'c2'));
  await until('the agent has a process', () => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').trim());
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  signal(stateOf(folder)!.pid, 'SIGKILL');
  await assert.rejects(second, code('unknown'));
  await assert.rejects(third, code('gone'));
  await until('gone', () => heard.ended.length === 1);
  assert.equal(heard.ended[0]!.why, 'lost');
  assert.ok(!isLiving(pid), 'gone is told only once the agent is gone too');
  assert.equal(events().at(-1)?.type, 'words');
  await handle.do('c1', send('a'));
});

test('a pid used again by another program is not taken for the runner', async (t) => {
  const crafted = (state: object) => {
    const folder = path.join(newFolder('run-'), 'abcdefghijkl');
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'start.json'), JSON.stringify({ token: 'x', input: inputFor([]), graceMs: 0 }));
    fs.writeFileSync(path.join(folder, 'state.json'), JSON.stringify({ last: 0, busy: true, ...state }));
    return folder;
  };
  const stranger = spawn('sleep', ['1000'], { detached: true });
  // Nor is one that began before the machine did, even if its command names the folder.
  const older = spawn('sh', ['-c', 'sleep 1000; : abcdefghijkl'], { detached: true });
  t.after(() => { for (const one of [stranger, older]) signal(-one.pid!, 'SIGKILL'); });
  for (const folder of [crafted({ pid: stranger.pid, began: Date.now() }), crafted({ pid: older.pid, began: 1 })]) {
    const { heard } = open(t, folder, 0);
    await until('gone', () => heard.ended.length === 1);
    assert.equal(heard.ended[0]!.why, 'lost');
  }
  assert.ok(stranger.exitCode === null && stranger.signalCode === null && isLiving(stranger.pid!));
  assert.ok(older.exitCode === null && older.signalCode === null && isLiving(older.pid!));
});

test('a home with a long name and spaces: the socket still fits', async (t) => {
  const runs = path.join(newFolder(), 'My folder, café '.repeat(8).trim(), 'run');
  const { handle, events, folder } = await begin(t, {}, {}, runs);
  assert.ok(Buffer.byteLength(path.join(folder, 'sock')) > 150);
  await handle.do('c1', send('a'));
  await until('the answer', () => events().some((event) => event.type === 'turn-over'));
  assert.deepEqual((await findRunners(runs)).map((found) => found.living), [true]);
});

test('a folder where nobody ever began is given up, and a runner that comes late leaves again', async (t) => {
  const folder = newFolder();
  fs.writeFileSync(path.join(folder, 'start.json'), JSON.stringify({ token: 'x', input: inputFor([words('late')]) }), { mode: 0o600 });
  fs.writeFileSync(path.join(folder, 'runner.txt'), 'It could not begin');
  const { heard, handle } = open(t, folder, 0);
  await assert.rejects(handle.do('c1', send('a')), code('gone'));
  await until('gone', () => heard.ended.length === 1);
  assert.deepEqual([heard.ended[0]!.why, heard.ended[0]!.error?.text], ['never-began', 'It could not begin']);
  const late = spawn(process.execPath, [path.join(import.meta.dirname, '../../../runner/main.ts'), folder], { stdio: 'ignore' });
  await once(late, 'exit');
  assert.equal(late.exitCode, 3);
  assert.ok(!fs.existsSync(path.join(folder, 'log.jsonl')));
});

test('a runner that dies at birth is given up without leaving a word on the disk', async (t) => {
  const ear = listener();
  const input = inputFor([words('a')]);
  // Node itself refuses to start with this, long before any line of the runner.
  const handle = await startRunner(newFolder('run-'), { ...input, environment: { ...input.environment, NODE_OPTIONS: '--no-such-option' } }, ear.hearing);
  t.after(() => handle.letGo());
  await assert.rejects(handle.do('c1', send('a')), code('gone'));
  await until('gone', () => ear.heard.ended.length === 1);
  assert.equal(ear.heard.ended[0]!.why, 'never-began');
  assert.match(ear.heard.ended[0]!.error!.text, /no-such-option/);
  assert.ok(!fs.existsSync(path.join(handle.folder, 'given-up')));
});

test('a runner that tells something twice is heard once', async (t) => {
  const folder = newFolder();
  fs.writeFileSync(path.join(folder, 'start.json'), JSON.stringify({ token: 'x', input: inputFor([]) }));
  const frame = (seq: number) => `${JSON.stringify({ type: 'event', numbered: { seq, at: 1, event: words(`${seq}`, `w${seq}`) } })}\n`;
  const server = net.createServer((socket) => {
    socket.on('error', () => {});
    socket.write(frame(1) + frame(2) + frame(2));
    setImmediate(() => socket.write(frame(1) + frame(2) + frame(3)));
  });
  server.listen(path.join(folder, 'sock'));
  await once(server, 'listening');
  t.after(() => server.close());
  const { seqs } = open(t, folder, 0);
  await until('the third', () => seqs().includes(3));
  assert.deepEqual(seqs(), [1, 2, 3]);
});

test('what the core could not keep is told again', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { folder, handle } = await begin(t, [words('a'), words('b', 'w2')]);
  await until('both', () => [...readLog(folder, 0)].length === 2);
  handle.letGo();
  let failures = 3;
  const kept: number[] = [];
  const events = (numbered: NumberedEvent[]) => {
    if (failures > 0) { failures -= 1; throw new Error('The database is full'); }
    kept.push(...numbered.map((one) => one.seq));
  };
  open(t, folder, 0, { events });
  await until('both', () => kept.length === 2);
  assert.deepEqual(kept, [1, 2]);
});

test('what a command in the background prints is asked for, without the token of the person, and is not written down', async (t) => {
  const input = inputFor([{ type: 'background', items: [{ id: 'b', kind: 'command', title: 'prints gho_0123456789', since: 1, canStop: true }] }, { step: 'await', command: 'send' }]);
  const ear = listener();
  const handle = await startRunner(newFolder('run-'), { ...input, environment: { ...input.environment, GH_TOKEN: 'gho_0123456789' } }, ear.hearing);
  t.after(() => handle.letGo());
  await until('it runs', () => ear.events().length === 1);
  const run = { command: 'grep x others.log', folder: newFolder(), since: 1 };
  const before = fs.readdirSync(handle.folder).map((name) => fs.statSync(path.join(handle.folder, name)).size);
  assert.deepEqual(await handle.printed('b', run), { text: 'prints ••••••\n' });
  assert.equal(await handle.printed('other', run), null);
  const others = path.join(run.folder, 'others.log');
  fs.writeFileSync(others, 'gho_0123456789 went in\n');
  assert.deepEqual(await handle.printed('other', run), { text: '•••••• went in\n', file: others }, 'it says nothing itself, and names a log');
  assert.deepEqual(fs.readdirSync(handle.folder).map((name) => fs.statSync(path.join(handle.folder, name)).size), before);
  await handle.close();
  assert.equal(await handle.printed('b', run), null);
});

test('ping, letGo and a second door', async (t) => {
  const { folder, handle, heard, here } = await begin(t, {});
  assert.equal(here, 0);
  await until('here', () => heard.here > 0);
  assert.equal(await handle.ping(), true);
  const second = open(t, folder, 0);
  await until('the first is told', () => heard.takenOver === 1);
  assert.equal(await handle.ping(), false);
  await assert.rejects(handle.do('c1', send('a')), code('taken-over'));
  await second.handle.do('c1', send('a'));
  second.handle.letGo();
  await assert.rejects(second.handle.do('c2', send('b')), code('let-go'));
  assert.ok(isLiving(stateOf(folder)!.pid), 'a core that lets go does not end the runner');
  assert.deepEqual([heard.ended.length, second.heard.ended.length], [0, 0]);
});

test('close ends the runner and comes back when it is gone', async (t) => {
  const { handle, heard, folder, events } = await begin(t, [began, words('a')]);
  await until('the turn', () => events().length === 2);
  const { pid } = stateOf(folder)!;
  await handle.close();
  assert.ok(!isLiving(pid));
  assert.equal(heard.ended[0]!.why, 'closed');
  assert.deepEqual(events().at(-1), { type: 'turn-over', turnId: 't1', how: 'stopped' });
});

test('close ends a runner that does not answer any more', async (t) => {
  const { handle, heard, folder } = await begin(t, [began], { graceMs: 100 });
  await until('here', () => heard.here > 0);
  const { pid } = stateOf(folder)!;
  process.kill(pid, 'SIGSTOP');
  await handle.close();
  await gone(pid);
  assert.equal(heard.ended[0]!.why, 'lost');
});

test('close right after the start, before the runner is born', async (t) => {
  const { handle, heard, folder } = await begin(t, [began]);
  await handle.close();
  assert.equal(heard.ended.length, 1);
  await until('no runner', () => !stateOf(folder) || !isLiving(stateOf(folder)!.pid));
});

test('an agent that cannot be opened is gone with the reason, and its messages were never begun', async (t) => {
  const ear = listener();
  const handle: RunnerHandle = await startRunner(newFolder('run-'), { ...inputFor({}), adapter: 'nobody' }, ear.hearing);
  t.after(() => handle.letGo());
  await assert.rejects(handle.do('c1', send('a')), code('gone'));
  await until('gone', () => ear.heard.ended.length === 1);
  assert.deepEqual([ear.heard.ended[0]!.why, ear.heard.ended[0]!.error?.code], ['could-not-open', 'no-agent']);
});

test('an act of a kind this core does not know is kept as other', async (t) => {
  const { folder, handle } = await begin(t, [{ type: 'act', itemId: 'a1', act: { kind: 'teleport', to: 'Zoë' }, state: 'ok' } as unknown as AgentEvent]);
  await until('the event', () => [...readLog(folder, 0)].length === 1);
  handle.letGo();
  const { events } = open(t, folder, 0);
  await until('the event', () => events().length === 1);
  assert.deepEqual(events(), [{ type: 'act', itemId: 'a1', act: { kind: 'other', name: 'teleport', input: { kind: 'teleport', to: 'Zoë' } }, state: 'ok' }]);
});

test('folder, start.json and everything in it are the owner\'s alone', async (t) => {
  const { folder } = await begin(t, [words('a')]);
  await until('the event', () => fs.existsSync(path.join(folder, 'log.jsonl')) && stateOf(folder));
  assert.match(path.basename(folder), /^[a-z0-9]{12}$/);
  assert.equal(fs.statSync(folder).mode & 0o777, 0o700);
  for (const file of fs.readdirSync(folder)) assert.equal(fs.statSync(path.join(folder, file)).mode & 0o077, 0, file);
  assert.ok(startOf(folder)!.token.length >= 32);
  const core = await plug(folder);
  core.attach(0, 'guessed');
  await core.closed();
});

test('a call of a tool is done once, over however many lines it is asked for, and one of an earlier core not at all', async (t) => {
  const folder = newFolder('calls-');
  fs.writeFileSync(path.join(folder, 'start.json'), JSON.stringify({ token: 'x', input: inputFor([]) }));
  // The test is the runner.
  let line: net.Socket | null = null;
  const heard: ToRunner[] = [];
  const server = net.createServer((socket) => {
    line = socket;
    eachLine(socket, (texts) => heard.push(...texts.map((text) => JSON.parse(text))));
  });
  server.listen(path.join(folder, 'sock'));
  await once(server, 'listening');
  t.after(() => { server.close(); line?.destroy(); });
  const say = (frame: FromRunner) => void line!.write(`${JSON.stringify(frame)}\n`);
  const call = (id: string, again = false) => say({ type: 'call', id, name: 'goal_open', input: { n: 1 }, again });
  const answers = (id: string) => heard.flatMap((frame) => (frame.type === 'called' && frame.id === id ? [frame.answer] : []));

  const asked: { input: unknown; gone: AbortSignal }[] = [];
  const done = Promise.withResolvers<ToolAnswer>();
  const { handle } = open(t, folder, 0, { call: (_, input, gone, isAgain) => (isAgain ? Promise.resolve(null) : (asked.push({ input, gone }), done.promise)) });
  await until('the core', () => heard.some(({ type }) => type === 'attach'));
  call('a');
  await until('it is being done', () => asked.length === 1);
  const first = line;
  line!.destroy();
  await until('a new line', () => line !== first && heard.filter(({ type }) => type === 'attach').length === 2);
  call('a', true);
  call('b', true);
  await until('b', () => answers('b').length === 1);
  assert.deepEqual([answers('a'), answers('b')], [[], [null]], 'nobody knows what became of b');
  done.resolve({ ok: true, text: 'Open.' });
  await until('a', () => answers('a').length > 0);
  assert.deepEqual([answers('a')[0], asked.length], [{ ok: true, text: 'Open.' }, 1]);

  const wait = Promise.withResolvers<ToolAnswer>();
  done.promise = wait.promise;
  call('c');
  await until('c is being done', () => asked.length === 2);
  assert.equal(asked[1]!.gone.aborted, false);
  say({ type: 'hung-up', id: 'c' });
  await until('it is known that nobody waits', () => asked[1]!.gone.aborted);
  call('d');
  await until('d is being done', () => asked.length === 3);
  handle.letGo();
  assert.equal(asked[2]!.gone.aborted, true, 'a core that lets go waits for nothing any more');
});
