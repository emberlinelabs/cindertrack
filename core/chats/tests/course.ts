// What people do in four chats at once, over a core that is killed again and again, and what stands in the chats at the end.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

import { signal } from '../../../adapters/processes.ts';
import { scriptedEnvironment, type Script, type Step } from '../../../adapters/testkit/scripted.ts';
import type { AgentOptions } from '../../../protocol/commands.ts';
import type { AgentEvent, Ask } from '../../../protocol/events.ts';
import { newId } from '../../../protocol/ids.ts';
import type { Setup } from './core-process.ts';
import { Remote, type Look } from './remote.ts';

/** One chat at the end, without times and with ids as they first came: what two runs of the same course have in common. */
export interface Ending {
  rows: unknown[];
  line: unknown;
}

const began: AgentEvent = { type: 'turn-began', turnId: 't{n}' };
const over: AgentEvent = { type: 'turn-over', turnId: 't{n}', how: 'done' };
const person: Step = { step: 'person' };
const never: Step = { step: 'await', command: 'fold' };
const says = (text: string, item = 'w'): AgentEvent => ({ type: 'words', itemId: `${item}{n}`, who: 'agent', add: text });
const run = (state: 'running' | 'ok', item = 'a'): AgentEvent => ({ type: 'act', itemId: `${item}{n}`, act: { kind: 'run', command: 'npm test' }, state });
const asks = (ask: Ask): Step[] => [{ type: 'ask', askId: 'q{n}', ask }, { step: 'await', command: 'answer' }];
const permission: Ask = { kind: 'permission', act: { kind: 'run', command: 'rm x' }, fields: [], choices: [{ id: 'yes', allows: true, lasts: 'once' }, { id: 'no', allows: false, lasts: 'once' }] };
const secret: Ask = { kind: 'question', questions: [{ id: 'token', text: 'Your token?', options: [], many: false, free: true, secret: true }] };
const server = { id: 'b{n}', kind: 'command' as const, title: 'server', since: 1, canStop: true };

/** Every step of an agent takes a moment, so that a kill can fall between any two of them. */
function scriptIn(root: string): Script {
  let moments = 0;
  const moment = (ms: number): Step[] => {
    const file = path.join(root, `moment-${++moments}-{n}`);
    return [{ step: 'process', command: ['sh', '-c', `sleep ${ms / 1000}; : > '${file}'`] }, { step: 'go', file }];
  };
  const work: Step[] = [
    began, person, run('running'), ...moment(60), says('One '), says('two '), ...moment(70), says('three 🌧️'), run('ok'), ...moment(30),
    { type: 'used', input: 3, cacheRead: 5, cacheWritten: 7, output: 11, context: { used: 10, size: 100 } }, says('Done.', 'v'), over,
  ];
  return {
    work, 'work twice': work, 'work anew': work,
    ask: [began, person, ...asks(permission), ...moment(20), says('Thanks'), over],
    'ask a secret': [began, person, ...asks(secret), says('I shall not tell'), over],
    listen: [began, person, run('running'), { step: 'await', command: 'steer' }, person, ...moment(40), run('ok'), says('Heard'), over],
    hang: [began, person, run('running'), never],
    serve: [
      began, person, { type: 'background', items: [server] }, says('It runs'), over, ...moment(80),
      { type: 'turn-began', turnId: 'u{n}', woken: true }, says('It ended', 'x'), { type: 'background', items: [] }, { type: 'turn-over', turnId: 'u{n}', how: 'done' },
    ],
  };
}

const options: AgentOptions = { model: null, effort: null, permission: 'ask', fast: false };
/** The turns that are over, once none runs. */
const turnsOf = ({ rows, line }: Look) => (line.state === 'resting' ? rows.filter((row) => row.kind === 'turn' && row.body.how !== 'running').length : -1);
const isActing = ({ rows }: Look) => rows.some((row) => row.kind === 'act' && row.body.state === 'running');

/** What a person does in one chat, round after round; the ids of the chats it leaves. */
async function talk(remote: Remote, name: string, rounds: number): Promise<string[]> {
  const chatId = newId();
  const branches: string[] = [];
  for (let round = 1; round <= rounds; round++) branches.push(await talkOnce(remote, `${name}-${round}`, chatId, round));
  return [chatId, ...branches];
}

/** Each round leaves six turns more. */
async function talkOnce(remote: Remote, name: string, chatId: string, round: number): Promise<string> {
  const before = (round - 1) * 6;
  const { act } = remote;
  let count = 0;
  const message = (text: string) => ({ id: `${name}-${++count}`, text, files: [] });
  const send = (text: string) => act({ type: 'send', chatId, message: message(text) });
  const until = (what: string, holds: (look: Look) => boolean, id = chatId) => remote.until(id, `${name}: ${what}`, holds);
  const turnsOver = (look: Look) => turnsOf(look) - before;

  if (round === 1) await act({ type: 'chat-begin', chatId, projectId: 'p', adapter: 'scripted', options, message: message('work'), ownFolder: false });
  else await send('work');
  await send('work twice');
  await until('two turns', (look) => turnsOver(look) === 2);

  await send('ask');
  await until('a question', ({ line }) => line.state === 'asking');
  const question = (await remote.look(chatId))!.rows.findLast((row) => row.kind === 'ask')!;
  const askId = question.kind === 'ask' ? question.body.askId : '';
  const answers = await Promise.allSettled([['phone', 'yes'], ['laptop', 'no']].map(([by, choiceId]) => act({ type: 'answer', chatId, askId, answer: { kind: 'choice', choiceId: choiceId! } }, by)));
  assert.equal(answers.filter(({ status }) => status === 'fulfilled').length, 1, `${name}: one of two answers counts`);
  await until('three turns', (look) => turnsOver(look) === 3);

  await send('listen');
  await until('it acts', isActing);
  await act({ type: 'steer', chatId, message: message('and this') });
  await until('four turns', (look) => turnsOver(look) === 4);

  await send('hang');
  await until('it hangs', isActing);
  for (const text of ['work', 'plain words', 'to be changed', 'not wanted']) await send(text);
  const [first, second, third, fourth] = [count - 3, count - 2, count - 1, count].map((n) => `${name}-${n}`);
  await act({ type: 'queue-move', chatId, messageId: second!, to: 0 });
  await act({ type: 'queue-change', chatId, messageId: third!, text: 'changed words' });
  await act({ type: 'queue-take-back', chatId, messageId: fourth! });
  await act({ type: 'change', chatId, options: { effort: 'high' } });
  await act({ type: 'stop', chatId });
  const held = await until('it is stopped', (look) => turnsOver(look) === 5);
  assert.deepEqual([held.line.queue.map(({ id }) => id), held.line.queueHeld], [[second, first, third], true], `${name}: the queue is held`);
  await act({ type: 'queue-go-on', chatId });
  await until('eight turns', (look) => turnsOver(look) === 8);

  await send('serve');
  await until('its background woke it', (look) => turnsOver(look) === 10 && look.line.background.length === 0);
  await send('ask a secret');
  const asked = await until('the secret', ({ line }) => line.state === 'asking');
  const last = asked.rows.findLast((row) => row.kind === 'ask');
  await act({ type: 'answer', chatId, askId: last?.kind === 'ask' ? last.body.askId : '', answer: { kind: 'replies', replies: { token: { options: [], text: 'hunter2' } } } });
  await until('eleven turns', (look) => turnsOver(look) === 11);

  const branchId = newId();
  await act({ type: 'branch', chatId, itemId: third!, newChatId: branchId });
  await act({ type: 'go-back', chatId, itemId: second!, files: false });
  await act({ type: 'name', chatId, title: `Chat of ${name}` });
  await send('work anew');
  await act({ type: 'send', chatId: branchId, message: { id: `${name}-in-branch`, text: 'work', files: [] } });
  await until('six turns after going back', (look) => turnsOver(look) === 6);
  await until('the branch', (look) => turnsOver(look) === 8, branchId);
  return branchId;
}

/** Ids by the order in which they came, no times, and `root` by that name. */
function endingOf({ rows, line }: Look, root: string): Ending {
  const ids = new Map<string, string>();
  const plain = (value: unknown, name = ''): unknown => {
    if (/^(at|endedAt|firstSeq|lastSeq|since|warmUntil|isUp|createdAt|changedAt|answeredAt|cursor|folder)$/.test(name)) return undefined;
    if (typeof value === 'string' && /^(id|chatId|itemId|turnId|parent|askId|actId|messageId)$/.test(name)) return ids.get(value) ?? (ids.set(value, `id-${ids.size + 1}`), ids.get(value));
    // Chats branch off side by side, and which one is first is chance.
    if (typeof value === 'string') return value.replaceAll(root, 'ROOT').replace(/^Branch \d+: /, 'Branch: ');
    if (Array.isArray(value)) return value.map((one) => plain(one));
    if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, plain(one, key)]).filter(([, one]) => one !== undefined));
    return value;
  };
  return { rows: rows.map((row) => plain(row)), line: plain(line) };
}

const processesNaming = (words: string) =>
  spawnSync('ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout.split('\n').filter((line) => line.includes(words));

/** Who does something, and with which agent. */
export interface Cast {
  names: string[];
  /** What the agents need besides `root`, a folder of the course's own. */
  setup(root: string): Promise<Pick<Setup, 'environment' | 'restMs'>>;
  /** The ids of the chats it leaves. */
  talk(remote: Remote, name: string, rounds: number, root: string): Promise<string[]>;
  /** How long the core lives until it is killed. */
  life(roll: (below: number) => number): number;
  close?(): Promise<void>;
}

export const scriptedCast: Cast = {
  names: ['Ann', 'Ben', 'Cleo', 'Dan'],
  setup: async (root) => ({ environment: scriptedEnvironment(path.join(root, 'script.json'), scriptIn(root)), restMs: 1_500 }),
  talk,
  // Some die before they have begun, some while they take up what the last one left, some in the middle of the work.
  life: (roll) => (roll(4) ? 200 + roll(500) : roll(200)),
};

export interface Course {
  endings: Ending[];
  /** Kills while people were still at it. */
  kills: number;
  ms: number;
  /** Milliseconds from the start of each core until it held all runners again. */
  starts: number[];
  memory: Memory;
}

/** Runs the course once. `roll` says when the core is killed, `kills` how often at most; none is the undisturbed run. */
export async function runCourse({ cast = scriptedCast, kills, rounds, roll }: { cast?: Cast; kills: number; rounds: number; roll(below: number): number }): Promise<Course> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cindertrack-course-'));
  const [home, work] = [path.join(root, 'home'), path.join(root, 'work')];
  fs.mkdirSync(work);
  const remote = new Remote({ home, work, ...(await cast.setup(root)) });
  const watch = watchProcesses(root, () => remote.pid);
  const began = Date.now();
  try {
    remote.start();
    let isOver = false;
    let killed = 0;
    const starts: number[] = [];
    const people = Promise.all(cast.names.map((name) => cast.talk(remote, name, rounds, root))).finally(() => (isOver = true));
    const killer = (async () => {
      for (; killed < kills && !isOver; killed++) {
        await pause(cast.life(roll));
        if (isOver) break;
        await remote.kill();
        if (!roll(4)) await pause(roll(500));
        remote.start();
        const [from, pid] = [performance.now(), remote.pid];
        // Killed before it answers, the next one would answer for it.
        void remote.recovered().then(() => { if (remote.pid === pid) starts.push(Math.round(performance.now() - from)); });
      }
    })();
    const [chatIds] = await Promise.all([people, killer]);
    const looks = await Promise.all(chatIds.flat().map((chatId) => remote.look(chatId)));
    for (const look of looks) {
      const read = look!.rows.flatMap((row) => (row.kind === 'words' && row.body.who === 'person' ? row.body.messageId : []));
      assert.equal(new Set(read).size, read.length, 'every message is read once');
      assert.deepEqual([look!.line.queue, look!.line.state], [[], 'resting']);
    }
    await remote.close();
    const file = fs.readdirSync(home).filter((name) => name.startsWith('cindertrack.db')).map((name) => fs.readFileSync(path.join(home, name), 'latin1')).join('');
    assert.ok(!file.includes('hunter2'), 'the secret stands nowhere');
    const ms = Date.now() - began;
    // Without a core they rest, then leave by themselves, and take all they started with them.
    const left = () => [...processesNaming(root), ...watch.living()];
    for (const end = Date.now() + 60_000; left().length > 0; await pause(50)) if (Date.now() > end) assert.fail(`left behind:\n${left().join('\n')}`);
    return { endings: looks.map((look) => endingOf(look!, root)), kills: killed, ms, starts, memory: watch.memory };
  } finally {
    watch.stop();
    await remote.kill().catch(() => {});
    for (const line of [...processesNaming(root), ...watch.living()]) signal(Number.parseInt(line, 10), 'SIGKILL');
    await cast.close?.();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** The most that was seen at one time, in MB of resident memory. What processes share is counted in each. */
export interface Memory {
  core: number;
  runners: { count: number; each: number };
  /** What the runners started: the agents' own programs, and theirs. */
  below: { count: number; each: number };
}

/** Looks every second at the core, its runners and everything they started, also what has left their group. */
function watchProcesses(root: string, corePid: () => number | undefined) {
  const seen = new Map<number, string>();
  const memory: Memory = { core: 0, runners: { count: 0, each: 0 }, below: { count: 0, each: 0 } };
  const mb = (kb: number) => Math.round(kb / 1024);
  const all = () =>
    spawnSync('ps', ['-axww', '-o', 'pid=,ppid=,rss=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout.split('\n').flatMap((line) => {
      const [, pid, parent, rss, command = ''] = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/) ?? [];
      return pid ? [{ pid: Number(pid), parent: Number(parent), rss: Number(rss), command }] : [];
    });
  const most = (some: { rss: number }[], known: { count: number; each: number }) =>
    some.length < known.count ? known : { count: some.length, each: Math.max(some.length === known.count ? known.each : 0, mb(some.reduce((sum, { rss }) => sum + rss, 0) / (some.length || 1))) };
  const timer = setInterval(() => {
    const now = all();
    const runners = now.filter(({ command }) => /runner.main\.[jt]s/.test(command) && command.includes(root));
    const below = [...runners];
    for (const one of below) below.push(...now.filter(({ parent }) => parent === one.pid));
    const started = below.slice(runners.length);
    for (const { pid, command } of started) seen.set(pid, command);
    memory.core = Math.max(memory.core, mb(now.find(({ pid }) => pid === corePid())?.rss ?? 0));
    memory.runners = most(runners, memory.runners);
    // Commands of a second beside programs that stay would only blur the number.
    memory.below = most(started.filter(({ parent }) => runners.some(({ pid }) => pid === parent)), memory.below);
  }, 1_000);
  return {
    memory,
    /** Those of them that live now under the same number and the same command. */
    living: (): string[] => (seen.size === 0 ? [] : all().filter(({ pid, command }) => seen.get(pid) === command).map(({ pid, command }) => `${pid} ${command}`)),
    stop: () => clearInterval(timer),
  };
}
