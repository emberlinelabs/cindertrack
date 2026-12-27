import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test, type TestContext } from 'node:test';

import type { LiveAgent } from '../../adapters/contract.ts';
import type { RunnerCommand } from '../../protocol/commands.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import { live, type Ended } from '../life.ts';
import { openLog, type Line, type Trouble } from '../log.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cindertrack-life-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));

const MINUTE = 60_000;
const began: AgentEvent = { type: 'turn-began', turnId: 't1' };
const over: AgentEvent = { type: 'turn-over', turnId: 't1', how: 'done' };
const ask: AgentEvent = { type: 'ask', askId: 'q1', ask: { kind: 'plan', text: 'x' } };
const send = (text: string): RunnerCommand => ({ type: 'send', message: { id: text, text, files: [] } });

/** Everything that is ready to go on has gone on: nothing in here waits for a clock or a disk. */
const settle = async () => { for (let n = 0; n < 5; n += 1) await new Promise((resolve) => setImmediate(resolve)); };

/** A runner without a process: the test holds the agent, the core's end and the clock. */
function begin(t: TestContext, change: Partial<LiveAgent> = {}, opening?: Promise<void>) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const log = openLog(fs.mkdtempSync(path.join(root, 'f-')));
  const given: string[] = [];
  const said: [string, Trouble | null][] = [];
  const ended: Ended[] = [];
  let tell!: (event: AgentEvent) => void;
  const agent: LiveAgent = {
    send: async (message) => void given.push(`send ${message.text}`),
    stop: async () => void given.push('stop'),
    answer: async (askId) => void given.push(`answer ${askId}`),
    close: async () => void given.push('close'),
    ...change,
  };
  const life = live({
    log, openMs: 20 * MINUTE, restMs: 10 * MINUTE, graceMs: 5_000,
    open: async (hear) => { tell = hear; await opening; return agent; },
    say: (id, error) => said.push([id, error]),
    grown: () => {}, changed: () => {}, over: (end) => ended.push(end),
  });
  const lines = (): Line[] => [...log.read(0)];
  return {
    life, given, said, ended, log, lines,
    tell: (event: AgentEvent) => tell(event),
    events: () => lines().flatMap((line) => ('seq' in line ? line.event : [])),
    commands: () => lines().filter((line) => !('seq' in line)),
    pass: async (ms: number) => { t.mock.timers.tick(ms); await settle(); },
  };
}

test('a secret reaches the agent and stands nowhere in the file, whatever the adapter says of it', async (t) => {
  const heard: unknown[] = [];
  const { life, tell, events, log } = begin(t, { answer: async (askId, answer) => { heard.push(answer); tell({ type: 'ask-over', askId, answer }); } });
  await settle();
  const question = (id: string, secret?: boolean) => ({ id, text: id, options: [], many: false, free: true, ...(secret && { secret }) });
  tell(began);
  tell({ type: 'ask', askId: 'q1', ask: { kind: 'question', questions: [question('name'), question('token', true)] } });
  const answer = { kind: 'replies' as const, replies: { name: { options: [], text: 'café' }, token: { options: [], text: 'hunter2' } } };
  life.take('c1', { type: 'answer', askId: 'q1', answer });
  await settle();
  assert.deepEqual(heard, [answer]);
  assert.deepEqual(events().at(-1), { type: 'ask-over', askId: 'q1', answer: { kind: 'replies', replies: { name: { options: [], text: 'café' }, token: { options: [] } } } });
  assert.doesNotMatch(JSON.stringify([...log.read(0)]), /hunter2/);
});

test('another answer under the same id is told so, unless the first one was not taken', async (t) => {
  let isTaken = true;
  const { life, tell, said, log } = begin(t, { answer: async () => { if (!isTaken) throw Object.assign(new Error('Too short'), { code: 'wrong-answer' }); } });
  await settle();
  tell(began);
  const give = async (id: string, text: string) => {
    life.take(id, { type: 'answer', askId: 'q1', answer: { kind: 'replies', replies: { token: { options: [], text } } } });
    await settle();
  };
  await give('c1', 'hunter2');
  await give('c1', 'hunter2');
  await give('c1', 'other');
  isTaken = false;
  await give('c2', 'short');
  await give('c2', 'longer');
  assert.deepEqual(said.map(([id, error]) => [id, error?.code]), [['c1', undefined], ['c1', 'already-answered'], ['c2', 'wrong-answer']]);
  assert.doesNotMatch(JSON.stringify([...log.read(0)]), /hunter2|other|longer/);
});

test('at rest and confirmed it leaves after the rest time; with an open question it stays', async (t) => {
  const { life, tell, ended, given, pass, log } = begin(t);
  await settle();
  life.attached(0);
  tell(began);
  tell(ask);
  life.confirm(log.last);
  await pass(1_000 * MINUTE);
  assert.equal(ended.length, 0, 'a question waits as long as it takes');
  tell({ type: 'ask-over', askId: 'q1', answer: null });
  life.confirm(log.last);
  await pass(1_000 * MINUTE);
  assert.equal(ended.length, 0, 'a turn runs as long as it takes');
  tell(over);
  await pass(1_000 * MINUTE);
  assert.equal(ended.length, 0, 'the core has not confirmed the last event');
  life.confirm(log.last);
  await pass(10 * MINUTE - 1);
  assert.equal(ended.length, 0);
  await pass(1);
  assert.equal(ended[0]?.why, 'rested');
  assert.deepEqual(given, ['close']);
});

test('without a core it need not be confirmed, and what runs in the background keeps it', async (t) => {
  const { life, tell, ended, pass } = begin(t);
  await settle();
  life.attached(0);
  tell({ type: 'background', items: [{ id: 'b1', kind: 'command', title: 'x', since: 1, canStop: true }] });
  life.away();
  await pass(1_000 * MINUTE);
  assert.equal(ended.length, 0);
  tell({ type: 'background', items: [] });
  await pass(10 * MINUTE);
  assert.equal(ended[0]?.why, 'rested');
});

test('begun for a message that has not come yet, it waits as long as for its agent', async (t) => {
  const { life, ended, pass } = begin(t);
  await settle();
  life.attached(0);
  await pass(20 * MINUTE - 1);
  assert.equal(ended.length, 0);
  await pass(1);
  assert.equal(ended[0]?.why, 'rested');
});

test('a command that comes in the rest time begins it anew', async (t) => {
  const { life, ended, pass } = begin(t);
  await settle();
  await pass(9 * MINUTE);
  life.take('c1', send('a'));
  await pass(9 * MINUTE);
  assert.equal(ended.length, 0);
  await pass(1 * MINUTE);
  assert.equal(ended[0]?.why, 'rested');
});

test('commands go to the agent one at a time, in order, each with a line before and after', async (t) => {
  const gates: (() => void)[] = [];
  const given: string[] = [];
  const { life, commands } = begin(t, { send: (message) => { given.push(message.text); return new Promise((resolve) => gates.push(resolve)); } });
  life.take('c1', send('a'));
  life.take('c2', send('b'));
  await settle();
  assert.deepEqual(given, ['a']);
  assert.deepEqual(commands(), [{ doing: 'c1' }]);
  gates[0]!();
  await settle();
  assert.deepEqual(given, ['a', 'b']);
  gates[1]!();
  await settle();
  assert.deepEqual(commands(), [{ doing: 'c1' }, { did: 'c1' }, { doing: 'c2' }, { did: 'c2' }]);
});

test('a known id is answered as before and not done again, nor while it is being done', async (t) => {
  let finish = () => {};
  let count = 0;
  const { life, said, given, commands } = begin(t, {
    send: (message) => {
      count += 1;
      return message.text === 'bad' ? Promise.reject(Object.assign(new Error('No'), { code: 'no' })) : new Promise((resolve) => (finish = resolve));
    },
  });
  life.take('c1', send('a'));
  await settle();
  life.take('c1', send('a'));
  life.take('c2', send('bad'));
  await settle();
  assert.equal(count, 1);
  assert.deepEqual(said, [], 'its answer is still to come');
  finish();
  await settle();
  life.take('c1', send('a'));
  life.take('c2', send('bad'));
  life.take('c3', { type: 'stop' });
  await settle();
  life.take('c3', { type: 'stop' });
  assert.equal(count, 2);
  assert.deepEqual(given, ['stop'], 'a second stop would hit the wrong turn');
  assert.deepEqual(said, [['c1', null], ['c2', { code: 'no', text: 'No' }], ['c3', null]]);
  assert.deepEqual(commands().at(-1), { did: 'c3' });
});

test('stop and answer work while a send hangs; what the agent was not given yet is stopped with it', async (t) => {
  const { life, tell, given, commands } = begin(t, { send: () => new Promise(() => {}), change: async () => {} });
  life.take('c1', send('hangs'));
  life.take('c2', send('waits'));
  life.take('c3', { type: 'change', options: { model: 'big' } });
  await settle();
  tell(began);
  tell(ask);
  life.take('c4', { type: 'answer', askId: 'q1', answer: { kind: 'plan', agreed: true } });
  life.take('c5', { type: 'stop' });
  await settle();
  assert.deepEqual(given, ['answer q1', 'stop']);
  assert.deepEqual(commands(), [
    { doing: 'c1' }, { doing: 'c4' },
    { did: 'c2', error: { code: 'stopped', text: 'Stopped before the agent was given it' } },
    { doing: 'c5' }, { did: 'c4' }, { did: 'c5' },
  ]);
});

test('what ends after a Stop, and before its turn does, says so; what failed before, or in the next turn, does not', async (t) => {
  const { life, tell, events } = begin(t);
  await settle();
  const act = (itemId: string, state: 'running' | 'failed' | 'ok'): AgentEvent => ({ type: 'act', itemId, act: { kind: 'run', command: 'sleep 9' }, state });
  life.take('c0', { type: 'stop' });
  tell(began);
  tell(act('a1', 'failed'));
  tell(act('a2', 'running'));
  life.take('c1', { type: 'stop' });
  tell(act('a2', 'running'));
  tell(act('a2', 'failed'));
  tell({ type: 'turn-over', turnId: 't1', how: 'stopped' });
  tell({ type: 'turn-began', turnId: 't2' });
  tell(act('a3', 'failed'));
  await settle();
  assert.deepEqual(events().flatMap((event) => (event.type === 'act' ? [[event.itemId, event.state, event.stopped]] : [])), [
    ['a1', 'failed', undefined], ['a2', 'running', undefined], ['a2', 'running', undefined], ['a2', 'failed', true], ['a3', 'failed', undefined],
  ]);
});

test('a message is taken back: from those that wait here, else by the agent, also while a send hangs', async (t) => {
  const asked: string[] = [];
  const { life, commands } = begin(t, {
    send: () => new Promise(() => {}),
    takeBack: async (messageId) => { asked.push(messageId); return messageId === 'in the agent'; },
  });
  life.take('c1', send('hangs'));
  life.take('c2', send('waits'));
  await settle();
  for (const [id, messageId] of [['c3', 'waits'], ['c4', 'in the agent'], ['c5', 'read']] as const) life.take(id, { type: 'take-back', messageId });
  await settle();
  assert.deepEqual(asked, ['in the agent', 'read']);
  const answers = commands().flatMap((line) => ('did' in line ? [[line.did, line.error?.code]] : []));
  assert.deepEqual(answers.sort(), [['c2', 'taken-back'], ['c3', undefined], ['c4', undefined], ['c5', 'too-late']]);
});

test('a message that waits for the agent to open is stopped before it begins', async (t) => {
  let open = () => {};
  const { life, given, commands } = begin(t, {}, new Promise((resolve) => (open = resolve)));
  life.take('c1', send('a'));
  life.take('c2', { type: 'stop' });
  life.take('c3', { type: 'answer', askId: 'q1', answer: { kind: 'plan', agreed: true } });
  open();
  await settle();
  life.take('c4', send('b'));
  await settle();
  assert.deepEqual(given, ['send b']);
  const errors = commands().flatMap((line) => ('did' in line ? [[line.did, line.error?.code]] : []));
  assert.deepEqual(errors, [['c1', 'stopped'], ['c2', undefined], ['c3', 'not-open'], ['c4', undefined]]);
});

test('what an agent cannot do is refused by name', async (t) => {
  const { life, commands } = begin(t);
  await settle();
  life.take('c1', { type: 'fold' });
  await settle();
  assert.deepEqual(commands(), [{ doing: 'c1' }, { did: 'c1', error: { code: 'cannot', text: 'This agent cannot do that.' } }]);
  life.take('c2', { type: 'cap', tokens: 1_000 });
  await settle();
  assert.deepEqual(commands().at(-1), { did: 'c2' }, 'a cap is no order: the core counts too');
});

test('an agent that cannot be opened: it leaves with the reason, and no command counts as begun', async (t) => {
  const { life, ended, commands } = begin(t, {}, Promise.reject(Object.assign(new Error('There is no folder x'), { code: 'no-folder' })));
  life.take('c1', send('a'));
  await settle();
  assert.deepEqual([ended[0]?.why, ended[0]?.error], ['could-not-open', { code: 'no-folder', text: 'There is no folder x' }]);
  assert.deepEqual(commands(), []);
});

test('an agent that never opens does not keep the process for ever', async (t) => {
  const { life, ended, pass } = begin(t, {}, new Promise(() => {}));
  life.take('c1', send('a'));
  await pass(20 * MINUTE);
  assert.equal(ended.length, 0, 'it has its grace');
  await pass(5_000);
  assert.deepEqual([ended[0]?.why, ended[0]?.error?.code], ['could-not-open', 'open-hangs']);
});

test('close: the agent has 5 seconds, then what it left open is ended for it, once', async (t) => {
  const { life, tell, ended, events, pass } = begin(t, { close: () => new Promise(() => {}) });
  await settle();
  tell(began);
  tell(ask);
  tell({ type: 'words', itemId: 'w1', who: 'agent', add: 'half a sen' });
  void life.leave('closed');
  life.take('c9', send('too late'));
  await pass(4_999);
  assert.equal(ended.length, 0);
  await pass(1);
  assert.equal(ended[0]?.why, 'closed');
  tell(over);
  assert.deepEqual(events().slice(2), [
    { type: 'words', itemId: 'w1', who: 'agent', add: 'half a sen' },
    { type: 'ask-over', askId: 'q1', answer: null },
    { type: 'turn-over', turnId: 't1', how: 'stopped' },
  ]);
  void life.leave('terminated');
  await pass(10_000);
  assert.equal(ended.length, 1);
});

test('whatever goes wrong while it leaves, it leaves', async (t) => {
  const { life, tell, ended } = begin(t, { close: () => { throw new Error('No'); } });
  await settle();
  tell(began);
  t.mock.method(Set.prototype, 'delete', () => { throw new Error('anything at all'); });
  await life.leave('closed').catch(() => {});
  t.mock.restoreAll();
  assert.equal(ended[0]?.why, 'closed');
});

test('close: what the agent itself says at the end is kept, and nothing is added', async (t) => {
  let tell!: (event: AgentEvent) => void;
  const running = begin(t, { close: async () => tell({ type: 'turn-over', turnId: 't1', how: 'stopped' }) });
  tell = running.tell;
  await settle();
  tell(began);
  await running.life.leave('closed');
  assert.deepEqual(running.events(), [began, { type: 'turn-over', turnId: 't1', how: 'stopped' }]);
});

test('a question the agent forgot is over with its turn, unless something still runs in the background', async (t) => {
  const { tell, events } = begin(t);
  await settle();
  tell(began);
  tell(ask);
  tell(over);
  tell({ type: 'ask-over', askId: 'q1', answer: null });
  assert.deepEqual(events(), [began, ask, over, { type: 'ask-over', askId: 'q1', answer: null }]);
  tell({ type: 'background', items: [{ id: 'b1', kind: 'helper', title: 'x', since: 1, canStop: true }] });
  tell({ ...began, turnId: 't2' } as AgentEvent);
  tell({ ...ask, askId: 'q2' } as AgentEvent);
  tell({ ...over, turnId: 't2' } as AgentEvent);
  assert.equal(events().filter((event) => event.type === 'ask-over').length, 1);
});

test('a full disk ends the turn as failed with that reason; stop still works', async (t) => {
  const { life, tell, ended, events, said, given, log } = begin(t);
  await settle();
  tell(began);
  const { add, note } = log;
  const full = () => { throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); };
  log.note = full;
  life.take('c1', send('a'));
  life.take('c2', { type: 'stop' });
  await settle();
  assert.deepEqual(said, [['c1', { code: 'disk-full', text: 'ENOSPC: no space left on device, write' }], ['c2', null]]);
  assert.deepEqual(given, ['stop']);
  log.add = full;
  log.makeRoom = () => { log.add = add; log.note = note; };
  tell({ type: 'said', itemId: 's1', level: 'info', text: 'this does not fit' });
  await settle();
  const error = { code: 'disk-full', text: 'ENOSPC: no space left on device, write' };
  assert.deepEqual(events(), [began, { type: 'turn-over', turnId: 't1', how: 'failed', error }]);
  assert.deepEqual([ended[0]?.why, ended[0]?.error, given.at(-1)], ['disk', error, 'close']);
});
