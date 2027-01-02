import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { signal } from '../../../adapters/processes.ts';
import type { Adapter } from '../../../adapters/contract.ts';
import { scriptedAdapter, type Step } from '../../../adapters/testkit/scripted.ts';
import type { AgentEvent, Ask } from '../../../protocol/events.ts';
import { newId } from '../../../protocol/ids.ts';
import { startRunner } from '../runner-door.ts';
import { changeHeldFor } from '../queue.ts';
import { handClock, message, openWorld, options, until } from './world.ts';

const began: AgentEvent = { type: 'turn-began', turnId: 't{n}' };
const over: AgentEvent = { type: 'turn-over', turnId: 't{n}', how: 'done' };
const person: Step = { step: 'person' };
const says = (text: string, itemId = 'w{n}'): AgentEvent => ({ type: 'words', itemId, who: 'agent', add: text });
const act = (state: 'running' | 'ok'): AgentEvent => ({ type: 'act', itemId: 'a{n}', act: { kind: 'run', command: 'x' }, state });
const permission: Ask = { kind: 'permission', act: { kind: 'run', command: 'rm x' }, fields: [], choices: [{ id: 'yes', allows: true, lasts: 'once' }] };
const never: Step = { step: 'await', command: 'fold' };

test('a chat begins with its first message, and goes on with the next in the same runner', async (t) => {
  const w = await openWorld(t, {});
  const chatId = await w.begin('  Hello there,\n\n wide   world  ');
  assert.equal(w.line(chatId).title, 'Hello there, wide world');
  await w.turns(chatId, 1);
  const { runId, agentSession } = w.chat(chatId);
  await w.send(chatId, 'two');
  await w.turns(chatId, 2);
  assert.deepEqual(w.said(chatId).slice(2), ['> two', 'two']);
  assert.deepEqual([w.chat(chatId).runId, w.runs(), typeof agentSession], [runId, [runId], 'string']);
  const { offers, preface, skills, moreFolders, chatId: its } = w.startOf(chatId);
  assert.deepEqual([its, offers!.some(({ name }) => name === 'goal_open'), skills.length > 0, moreFolders], [chatId, true, true, [path.join(w.home, 'files', chatId)]]);
  assert.match(preface!, /goal/);
});

test('a chat with "Nothing added" begins with the screens and pages it can show alone, and without those with the way to ask for helpers alone', async (t) => {
  const w = await openWorld(t, {});
  const one = await w.begin('one', { level: 'plain' });
  await w.turns(one, 1);
  const drawing = w.startOf(one);
  assert.deepEqual([drawing.offers?.map(({ name }) => name), drawing.preface, drawing.skills.map(({ id }) => id), drawing.helpers], [['helper_start', 'surface_put', 'surface_data', 'surface_wait', 'screen_show', 'screen_propose'], null, ['draw'], true]);
  w.core.settings.change('all', { surfaces: false });
  w.store.settings.set('all', 'agents-screen', 'off');
  const two = await w.begin('two', { level: 'plain' });
  await w.turns(two, 1);
  const { offers, preface, skills, helpers } = w.startOf(two);
  assert.deepEqual([offers?.map(({ name }) => name), preface, skills, helpers], [['helper_start'], null, [], true]);
});

test('the same chat begun twice, and the same message sent twice, are one', async (t) => {
  const w = await openWorld(t, {});
  const chatId = newId();
  const first = message('one');
  await Promise.all([1, 2].map(() => w.begin('one', { chatId, message: first })));
  await Promise.all([1, 2].map(() => w.send(chatId, 'two', 'the-second')));
  await w.turns(chatId, 2);
  await w.send(chatId, 'one', first.id);
  await w.send(chatId, 'three');
  await w.turns(chatId, 3);
  assert.deepEqual(w.said(chatId), ['> one', 'one', '> two', 'two', '> three', 'three']);
});

test('a runner is started when there is something to say, not when a core begins', async (t) => {
  const w = await openWorld(t, {}, { timing: { restMs: 100 } });
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  await until('the runner has gone to rest', () => w.runs().length === 0);
  await w.restart();
  await w.act({ type: 'seen', chatId });
  assert.deepEqual([w.runs(), w.chat(chatId).unread], [[], false]);
});

test('a chat whose runner has gone to rest goes on with resume, begun as at first', async (t) => {
  const w = await openWorld(t, {}, { timing: { restMs: 500 } });
  const chatId = await w.begin('one');
  await until('it runs', () => !w.chat(chatId).runOver);
  const first = w.startOf(chatId);
  await until('the runner has gone to rest', () => w.runs().length === 0);
  const { agentSession, runId } = w.chat(chatId);
  w.core.settings.change('p', { level: 'thorough' });
  await w.send(chatId, 'two');
  await until('the next runner', () => w.chat(chatId).runId !== runId && !w.chat(chatId).runOver);
  const second = w.startOf(chatId);
  assert.deepEqual(second.resume, { agentSession, asNew: false });
  assert.deepEqual([second.skills, second.preface, second.helpers, second.offers], [first.skills, first.preface, first.helpers, first.offers]);
  await w.turns(chatId, 2);
  assert.deepEqual(w.said(chatId), ['> one', 'one', '> two', 'two']);
});

test('the core goes and comes back in a turn: the turn went on, and what was written meanwhile is there', async (t) => {
  const go = path.join(fs.mkdtempSync('/tmp/cindertrack-go-'), 'go');
  t.after(() => fs.rmSync(path.dirname(go), { recursive: true }));
  const w = await openWorld(t, { work: [began, person, act('running'), { step: 'go', file: go }, act('ok'), says('done'), over] });
  const chatId = await w.begin('work');
  await until('the act', () => w.of(chatId, 'act').length === 1);
  await w.restart(() => fs.writeFileSync(go, ''));
  await w.turns(chatId, 1);
  assert.deepEqual(w.rows(chatId).map(({ kind }) => kind), ['turn', 'words', 'act', 'words']);
  assert.equal(w.of(chatId, 'act')[0]!.body.state, 'ok');
  assert.equal(w.runs().length, 1);
});

test('after an update a runner of the older build ends its turn, and the next message gets one of this build that resumes', async (t) => {
  const go = path.join(fs.mkdtempSync('/tmp/cindertrack-go-'), 'go');
  t.after(() => fs.rmSync(path.dirname(go), { recursive: true }));
  const w = await openWorld(t, { work: [began, person, { step: 'go', file: go }, says('done'), over] });
  const chatId = await w.begin('work');
  await until('the turn', () => w.chat(chatId).turnId);
  const { runId } = w.chat(chatId);
  const file = path.join(w.home, 'run', runId!, 'start.json');
  await w.restart();
  assert.equal(w.chat(chatId).runStale, false, 'the same build goes on with it');
  // Builds before this one did not write down which they were.
  await w.restart(() => fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), program: undefined })));
  assert.deepEqual([w.chat(chatId).runId, w.chat(chatId).turnId !== null], [runId, true], 'its turn goes on');
  fs.writeFileSync(go, '');
  await w.turns(chatId, 1);
  const { agentSession } = w.chat(chatId);
  await w.send(chatId, 'two');
  await w.turns(chatId, 2);
  assert.notEqual(w.chat(chatId).runId, runId);
  assert.deepEqual([w.startOf(chatId).resume, w.chat(chatId).runStale], [{ agentSession, asNew: false }, false]);
  assert.deepEqual(w.said(chatId), ['> work', 'done', '> two', 'two']);
});

test('after an update a chat gets the tools that came with it, and keeps its start where they are the same', async (t) => {
  const w = await openWorld(t, {}, { timing: { restMs: 100 } });
  const chatId = await w.begin('one');
  const again = async (text: string, count: number, part: object) => {
    await w.turns(chatId, count - 1);
    await until('the runner has gone to rest', () => w.runs().length === 0);
    w.store.chats.change(chatId, { start: { ...w.chat(chatId).start!, ...part } });
    await w.send(chatId, text);
    await w.turns(chatId, count);
    const { toolNames, preface, program } = w.chat(chatId).start!;
    return [toolNames.includes('helper_start'), preface, program !== undefined];
  };
  const older = { toolNames: ['goal_open'], preface: 'older words' };
  assert.deepEqual(await again('two', 2, older), [false, 'older words', true], 'the same build: as it began');
  const now = await again('three', 3, { ...older, program: undefined });
  assert.deepEqual([now[0], now[2]], [true, true]);
  assert.match(String(now[1]), /ask before you do it another way/);
  assert.deepEqual(await again('four', 4, { preface: 'older words', program: undefined }), [true, 'older words', true], 'its prompt cache is not thrown away for words');
  const { skills } = w.chat(chatId).start!;
  assert.ok(skills.length > 0);
  await again('five', 5, { skills: [], program: undefined });
  assert.deepEqual(w.chat(chatId).start!.skills, skills, 'a skill that was missing beside its tools comes too');
});

test('a runner that finished while the core was away: its file is folded, then its folder removed', async (t) => {
  const go = path.join(fs.mkdtempSync('/tmp/cindertrack-go-'), 'go');
  t.after(() => fs.rmSync(path.dirname(go), { recursive: true }));
  const w = await openWorld(t, { work: [began, person, { step: 'go', file: go }, says('done'), over] }, { timing: { restMs: 0 } });
  const chatId = await w.begin('work');
  await until('the turn', () => w.chat(chatId).turnId);
  const pid = await w.pidOf(chatId);
  await w.restart(async () => {
    fs.writeFileSync(go, '');
    await until('the runner has left', () => !signal(pid, 0));
  });
  await until('its folder is gone', () => w.runs().length === 0);
  assert.deepEqual(w.said(chatId), ['> work', 'done']);
  assert.deepEqual([w.chat(chatId).state, w.chat(chatId).runOver, w.chat(chatId).unread], ['resting', true, true]);
});

test('a runner that is gone without turn-over: the turn is lost, the chat can go on with resume', async (t) => {
  const w = await openWorld(t, { work: [began, person, act('running'), never] });
  const chatId = await w.begin('work');
  await until('the act', () => w.of(chatId, 'act').length === 1);
  await w.send(chatId, 'next');
  const { agentSession, runId } = w.chat(chatId);
  signal(await w.pidOf(chatId), 'SIGKILL');
  await until('it is lost', () => w.chat(chatId).state === 'lost' && w.chat(chatId).runOver);
  assert.deepEqual([w.of(chatId, 'turn')[0]!.body.how, w.of(chatId, 'act')[0]!.body.state], ['lost', 'lost']);
  assert.deepEqual([w.line(chatId).queue.map(({ text }) => text), w.line(chatId).queueHeld], [['next'], true], 'nothing goes on by itself');
  await w.act({ type: 'queue-go-on', chatId });
  await w.turns(chatId, 2);
  assert.notEqual(w.chat(chatId).runId, runId);
  assert.deepEqual(w.startOf(chatId).resume, { agentSession, asNew: false });
  assert.deepEqual([w.said(chatId), w.chat(chatId).state], [['> work', '> next', 'next'], 'resting']);
});

test('the adapter took a message and the runner died before its turn began: it waits, with the words that nobody knows if it was read', async (t) => {
  const w = await openWorld(t, [{ type: 'identity', agentSession: 's1' }, { step: 'await', command: 'fold' }]);
  const chatId = await w.begin('one');
  await until('the adapter has it', () => w.store.outbox.hasGiven(chatId));
  assert.deepEqual(w.line(chatId).queue.map(({ text }) => text), ['one'], 'it is still to be seen');
  signal(await w.pidOf(chatId), 'SIGKILL');
  await until('the runner is gone', () => w.chat(chatId).runOver);
  assert.deepEqual([w.line(chatId).queue.map(({ text }) => text), w.line(chatId).queueHeld, w.runs()], [['one'], true, []]);
  assert.match(w.of(chatId, 'said')[0]!.body.text, /Nobody knows if it was read/);
});

test('a runner killed while there was no core is found out by the next one', async (t) => {
  const w = await openWorld(t, { work: [began, person, act('running'), never] });
  const chatId = await w.begin('work');
  await until('the act', () => w.of(chatId, 'act').length === 1);
  const pid = await w.pidOf(chatId);
  await w.restart(() => void signal(pid, 'SIGKILL'));
  await until('it is lost', () => w.chat(chatId).state === 'lost');
  assert.deepEqual([w.of(chatId, 'act')[0]!.body.state, w.chat(chatId).doing, w.chat(chatId).since], ['lost', null, null]);

  const other = await w.begin('work');
  await until('the act', () => w.of(other, 'act').length === 1);
  const second = await w.pidOf(other);
  await w.restart(async () => {
    signal(second, 'SIGKILL');
    await until('it is dead', () => !signal(second, 0));
    fs.rmSync(path.join(w.home, 'run'), { recursive: true });
  });
  await until('also without its folder', () => w.chat(other).state === 'lost' && w.chat(other).runOver);
});

test('a question lives through a restart, and its answer counts once', async (t) => {
  const w = await openWorld(t, { work: [began, person, { type: 'ask', askId: 'q{n}', ask: permission }, { step: 'await', command: 'answer' }, says('thanks'), over] });
  const chatId = await w.begin('work');
  await until('the question', () => w.chat(chatId).state === 'asking');
  const { since } = w.chat(chatId);
  await w.restart();
  assert.deepEqual([w.chat(chatId).state, w.chat(chatId).since], ['asking', since]);
  const answer = { type: 'answer', chatId, askId: 'q1', answer: { kind: 'choice', choiceId: 'yes' } } as const;
  await w.act(answer, 'phone');
  await assert.rejects(w.act(answer, 'laptop'), { code: 'already-answered' });
  await w.restart();
  await w.turns(chatId, 1);
  assert.deepEqual(w.said(chatId), ['> work', 'thanks']);
  assert.deepEqual([w.of(chatId, 'ask')[0]!.body.by, w.store.asks.toDeliver(chatId)], ['phone', []]);
});

test('Stop in a turn: the queue is held, also after a restart, and "go on" sends it', async (t) => {
  const w = await openWorld(t, { work: [began, person, act('running'), never] });
  const chatId = await w.begin('work');
  await until('the act', () => w.of(chatId, 'act').length === 1);
  await w.act({ type: 'steer', chatId, message: message('unread') });
  await until('the agent has it', () => w.store.outbox.toTell(chatId).length === 0);
  await w.send(chatId, 'later');
  await w.act({ type: 'stop', chatId });
  await until('stopped', () => w.of(chatId, 'turn')[0]!.body.how === 'stopped');
  await until('it is back', () => w.line(chatId).queue.length === 2);
  await w.restart();
  assert.deepEqual([w.line(chatId).queue.map(({ text }) => text), w.line(chatId).queueHeld], [['unread', 'later'], true]);
  await w.act({ type: 'queue-go-on', chatId });
  await w.turns(chatId, 3);
  assert.deepEqual(w.said(chatId), ['> work', '> unread', 'unread', '> later', 'later']);
});

test('a turn whose share of the credits is used up in the moment of a Stop was stopped, and did not fail', async (t) => {
  const w = await openWorld(t, { work: [began, person, act('running'), { step: 'await', command: 'stop' }, { type: 'turn-over', turnId: 't{n}', how: 'failed', error: { code: 'budget_exhausted', text: 'x' } }] });
  const chatId = await w.begin('work');
  await until('the act', () => w.of(chatId, 'act').length === 1);
  await w.act({ type: 'stop', chatId });
  await until('it is over', () => w.chat(chatId).turnId === null);
  const { how, error } = w.of(chatId, 'turn')[0]!.body;
  assert.deepEqual([how, error], ['stopped', undefined]);
});

test('to change what the agent runs with: told to the runner that lives, or known to the next one', async (t) => {
  const w = await openWorld(t, {}, { timing: { restMs: 500 } });
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  await w.act({ type: 'change', chatId, options: { effort: 'high' } });
  await until('it is told', () => w.store.outbox.toTell(chatId).length === 0);
  await until('the runner has gone to rest', () => w.runs().length === 0);
  await w.act({ type: 'change', chatId, options: { model: 'big' } });
  await w.send(chatId, 'two');
  await until('the next runner', () => !w.chat(chatId).runOver);
  assert.deepEqual(w.startOf(chatId).options, { ...options, effort: 'high', model: 'big' });
  await w.turns(chatId, 2);
});

test('an agent that cannot be started holds the message and says why', async (t) => {
  const w = await openWorld(t, {});
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  signal(await w.pidOf(chatId), 'SIGKILL');
  await until('it is gone', () => w.chat(chatId).runOver);
  fs.rmdirSync(w.work);
  await w.send(chatId, 'two');
  await until('it says so', () => w.of(chatId, 'said').length === 1);
  await until('the runner is gone', () => w.runs().length === 0);
  assert.match(w.of(chatId, 'said')[0]!.body.text, /There is no folder/);
  assert.deepEqual([w.line(chatId).queue.map(({ text }) => text), w.line(chatId).queueHeld], [['two'], true]);
  fs.mkdirSync(w.work);
  await w.act({ type: 'queue-go-on', chatId });
  await w.turns(chatId, 2);
  assert.deepEqual(w.said(chatId).slice(-2), ['> two', 'two']);
});

test('a chat that is open in the agent\'s own program is not written to from here: the message waits and says why', async (t) => {
  t.mock.method(console, 'error', () => {});
  let isOpen = false;
  const elsewhere: Adapter = {
    ...scriptedAdapter(),
    async *outsideChats() {
      const { agentSession } = w.chat(chatId);
      yield { agentSession: agentSession!, folder: w.work, title: 'one', named: false, file: path.join(w.root, 'script.json'), size: 1, createdAt: 1, changedAt: 1 };
    },
    outsidePage: async () => ({ events: [], from: 0 }),
    openOutside: async (chats) => new Map(isOpen ? chats.map((chat) => [chat.agentSession, 'open']) : []),
  };
  const w = await openWorld(t, {}, { timing: { restMs: 300 }, outsideOf: [elsewhere] });
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  await until('the runner has gone to rest', () => w.runs().length === 0);
  await w.core.outside.look();
  isOpen = true;
  await w.send(chatId, 'two');
  await until('it says so', () => w.of(chatId, 'said').length === 1);
  assert.match(w.of(chatId, 'said')[0]!.body.text, /open in its own program/);
  assert.deepEqual([w.line(chatId).queue.map(({ text }) => text), w.line(chatId).queueHeld, w.runs()], [['two'], true, []]);
  isOpen = false;
  await w.act({ type: 'queue-go-on', chatId });
  await w.turns(chatId, 2);
  assert.deepEqual(w.said(chatId).slice(-2), ['> two', 'two']);
});

test('an agent that dies at every start is not started for ever', async (t) => {
  t.mock.method(console, 'error', () => {});
  const w = await openWorld(t, [{ step: 'crash', of: 'runner' }], { timing: { graceMs: 100 } });
  const chatId = await w.begin('one');
  await until('it gives up', () => w.line(chatId).queueHeld);
  await until('the runner is gone', () => w.runs().length === 0);
  assert.deepEqual([w.line(chatId).queue.length, w.of(chatId, 'said').length], [1, 1]);
});

test('a runner begun by a core that ended before it could write that down is taken up, one of nobody is left for a day', async (t) => {
  let ahead = 0;
  const w = await openWorld(t, {}, { clock: { now: () => Date.now() + ahead, at: () => () => {} } });
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  const input = w.startOf(chatId);
  signal(await w.pidOf(chatId), 'SIGKILL');
  await until('it is gone', () => w.chat(chatId).runOver);
  const nobody = { events() {}, gone() {} };
  await w.restart(async () => {
    const runs = path.join(w.home, 'run');
    for (const its of [input, { ...input, chatId: newId() }]) (await startRunner(runs, its, nobody)).letGo();
    fs.mkdirSync(path.join(runs, 'halffolder00'));
  });
  assert.deepEqual((await w.core.recovered).map(({ what }) => what).sort(), ['left', 'taken-up']);
  await w.send(chatId, 'two');
  await w.turns(chatId, 2);
  assert.deepEqual(w.said(chatId), ['> one', 'one', '> two', 'two']);
  assert.equal(w.runs().length, 3);
  ahead = 25 * 60 * 60_000;
  // Of a chat nobody knows, but something was said in it: that may be nowhere else.
  const words = path.join(w.home, 'run/oldercourse0');
  await w.restart(async () => {
    fs.mkdirSync(words);
    fs.writeFileSync(path.join(words, 'start.json'), JSON.stringify({ token: 'x', input: { ...input, chatId: newId() } }));
    fs.writeFileSync(path.join(words, 'state.json'), JSON.stringify({ pid: 2 ** 30 }));
    fs.writeFileSync(path.join(words, 'log.jsonl'), '{"doing":"a#1"}\n');
  });
  assert.deepEqual(w.runs().sort(), [w.chat(chatId).runId, 'oldercourse0'].sort());
});

test('the computer goes down in a turn: the chat waits with its queue', async (t) => {
  const w = await openWorld(t, { work: [began, person, act('running'), never] });
  const chatId = await w.begin('work');
  await until('the act', () => w.of(chatId, 'act').length === 1);
  await w.send(chatId, 'later');
  signal(await w.pidOf(chatId), 'SIGTERM');
  await until('the runner is gone', () => w.chat(chatId).runOver);
  assert.deepEqual([w.of(chatId, 'turn')[0]!.body.how, w.line(chatId).queue.length, w.line(chatId).queueHeld], ['stopped', 1, true]);
});

const hour = 60 * 60_000;
/** Each turn of "work" ends at a limit that is over in an hour. What has its time by then comes when a test lets it `ring`. */
async function worldWithLimit(t: TestContext) {
  const resetsAt = Date.now() + hour;
  const limited: Step[] = [
    began, person, { type: 'limits', limits: [{ id: 'five_hour', share: 1, resetsAt, blocked: true }] },
    { type: 'turn-over', turnId: 't{n}', how: 'failed', error: { code: 'limit', text: 'Limit reached' } },
  ];
  const alarms = new Map<() => void, number>();
  const clock = { ahead: 0 };
  const now = () => Date.now() + clock.ahead;
  const at = (time: number, work: () => void) => { alarms.set(work, time); return () => void alarms.delete(work); };
  const ring = () => { for (const [work, time] of alarms) if (time <= now()) { alarms.delete(work); work(); } };
  return { w: await openWorld(t, { work: limited }, { clock: { now, at } }), resetsAt, alarms, clock, ring };
}

test('what waits for the end of a limit is called off when the chat is put away, cleared or taken back', async (t) => {
  const { w } = await worldWithLimit(t);
  const ways: [string, (chatId: string) => Promise<unknown>][] = [
    ['archive', (chatId) => w.act({ type: 'archive', chatId, archived: true })],
    ['clear', (chatId) => w.act({ type: 'clear', chatId })],
    ['go back', (chatId) => w.act({ type: 'go-back', chatId, itemId: w.of(chatId, 'words')[0]!.itemId, files: false })],
  ];
  await Promise.all(ways.map(async ([name, act]) => {
    const chatId = await w.begin('work');
    await w.turns(chatId, 1);
    assert.notEqual(w.chat(chatId).goesOnAt, null, name);
    await act(chatId);
    assert.equal(w.chat(chatId).goesOnAt, null, name);
  }));
});

test('a message that waits for the plan to begin anew goes then, and no word of ours behind it', async (t) => {
  const { w, resetsAt, clock, ring } = await worldWithLimit(t);
  const chatId = await w.begin('work');
  await w.turns(chatId, 1);
  await w.act({ type: 'send', chatId, message: { ...message('and the rest'), later: { at: resetsAt + 60_000, plan: true } } });
  assert.equal(w.chat(chatId).goesOnAt, resetsAt + 60_000);
  clock.ahead = 2 * hour;
  ring();
  await w.turns(chatId, 2);
  assert.deepEqual([w.said(chatId).filter((line) => line.startsWith('> ')), w.line(chatId).queue], [['> work', '> and the rest'], []]);
});

for (const isPressed of [false, true]) test(`a limit ends a turn: the chat goes on by itself after the reset${isPressed ? ', where only a press for it alone said so' : ''}, also when the core was away at that time`, async (t) => {
  const { w, resetsAt, alarms, clock, ring } = await worldWithLimit(t);
  if (isPressed) w.store.settings.set('all', 'go-on-after-limit', null);
  const [first, second] = [await w.begin('work'), await w.begin('work')];
  await Promise.all([first, second].map((id) => w.turns(id, 1)));
  if (isPressed) for (const chatId of [first, first, second]) await w.act({ type: 'go-on-after-limit', chatId, on: true });
  await w.send(second, 'later');
  await w.turns(second, 2);
  assert.deepEqual([w.chat(first).goesOnAt, w.chat(second).goesOnAt], [resetsAt + 60_000, null], 'the second went on by hand');
  ring();
  assert.equal(w.line(first).queueHeld, true);
  alarms.clear();
  await w.restart(() => void (clock.ahead = 2 * hour));
  ring();
  await w.turns(first, 2);
  assert.match(w.said(first).at(-1)!, /Go on where you were/);
});

test('close leaves no work half done, and after it nothing is taken any more', async (t) => {
  const w = await openWorld(t, {});
  const closed = w.core;
  const chatId = await w.begin('one');
  const closing = closed.close();
  await assert.rejects(closed.act({ type: 'send', chatId, message: message('two') }, 'phone'), { code: 'closing' });
  await closing;
  await w.restart();
  await w.turns(chatId, 1);
  assert.deepEqual(w.said(chatId), ['> one', 'one']);
});

test('a message that is being changed goes by itself once its page is silent, counted anew after a restart', async (t) => {
  const { clock, alarms, put, ring } = handClock();
  const w = await openWorld(t, {}, { clock });
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  await w.act({ type: 'send', chatId, message: { ...message('two', 'messagetwo00'), later: { at: clock.now() + 3_600_000 } } });
  await w.act({ type: 'queue-hold', chatId, messageId: 'messagetwo00', by: 'page', held: true });
  await w.act({ type: 'queue-later', chatId, messageId: 'messagetwo00', later: null });
  await w.restart(() => {
    alarms.clear();
    put(3_600_000);
  });
  ring();
  // It would have gone before the third.
  await w.send(chatId, 'three');
  assert.deepEqual(w.line(chatId).queue.map(({ text, changing }) => [text, changing]), [['two', 'page'], ['three', undefined]]);
  put(changeHeldFor);
  ring();
  await w.turns(chatId, 3);
  assert.deepEqual(w.said(chatId).filter((text) => text.startsWith('>')), ['> one', '> two', '> three']);
});

test('a message for later goes at its time, also when the core was not there then', async (t) => {
  const { clock, alarms, put } = handClock();
  const w = await openWorld(t, {}, { clock });
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  const hour = 3_600_000;
  const later = { at: clock.now() + hour };
  await w.act({ type: 'send', chatId, message: { ...message('for later'), later } });
  await w.send(chatId, 'two');
  await w.turns(chatId, 2);
  assert.deepEqual(w.said(chatId).filter((text) => text.startsWith('>')), ['> one', '> two']);
  assert.deepEqual(w.line(chatId).queue.map((one) => one.later), [later]);
  await w.restart(() => {
    alarms.clear();
    put(2 * hour);
  });
  await w.turns(chatId, 3);
  assert.equal(w.said(chatId).at(-1), 'for later');
  assert.deepEqual(w.line(chatId).queue, []);
});

test("an agent of one's own works in a chat by the command line the person gave it", async (t) => {
  const program = path.join(import.meta.dirname, '../../../adapters/acp/tests/stand-in-agent.ts');
  const w = await openWorld(t, {}, { environment: () => process.env });
  const home = path.join(w.root, 'stand-in');
  fs.mkdirSync(home);
  const mine = { name: 'mine', command: `env STAND_IN_HOME=${home} ${process.execPath} ${program} own` };
  w.store.settings.set('all', 'own-agents', [mine]);
  const chatId = await w.begin('hello', { adapter: 'acp:mine' });
  await w.turns(chatId, 1);
  assert.deepEqual(w.startOf(chatId).ownAgent, mine);
  assert.deepEqual(w.of(chatId, 'words').map(({ body }) => body.who), ['person', 'agent']);
  assert.equal(w.of(chatId, 'turn')[0]!.body.how, 'done');
});
