// A chat that is full goes on in a new session of its agent, which gets what the old one wrote down for it.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import type { Script, Step } from '../../../adapters/testkit/scripted.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { order } from '../../../protocol/orders.ts';
import { openWorld, until } from './world.ts';

const began: AgentEvent = { type: 'turn-began', turnId: 't{n}' };
const over: AgentEvent = { type: 'turn-over', turnId: 't{n}', how: 'done' };
const person: Step = { step: 'person' };
const says = (text: string): AgentEvent => ({ type: 'words', itemId: 'w{n}', who: 'agent', full: text });
const used: AgentEvent = { type: 'used', input: 1, cacheRead: 1, cacheWritten: 1, output: 1, cacheMs: 3_600_000, context: { used: 900_000, size: 1_000_000 } };
const summary = 'Done: the cart. Open: the tax. Next: write tax.js';
/** Each session counts its turns from one, so here they carry the word they answer. */
const answers = (word: string): Step[] => [{ type: 'turn-began', turnId: word }, person, { step: 'echo' }, { type: 'turn-over', turnId: word, how: 'done' }];
const script: Script = { two: answers('two'), three: answers('three'), one: [began, person, says('secret detail'), used, over], [order('handOver')]: [began, person, says(summary), over] };

async function begin(t: TestContext, its: Script = script) {
  const w = await openWorld(t, its);
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  return { w, chatId, session: w.chat(chatId).agentSession, run: w.chat(chatId).runId };
}

test('the old session writes down what is needed, and the next message goes to a new one that knows this and no more', async (t) => {
  const { w, chatId, session, run } = await begin(t);
  await w.act({ type: 'fresh', chatId });
  await w.turns(chatId, 2);
  await until('the line stands there', () => w.of(chatId, 'folded').length === 1);
  assert.deepEqual([w.of(chatId, 'folded')[0]!.body.reason, w.chat(chatId).agentSession, w.line(chatId).context, w.line(chatId).warmUntil], ['fresh', null, null, null]);
  assert.equal(w.of(chatId, 'words').find(({ body }) => body.text === order('handOver'))!.body.from, 'app');
  await w.send(chatId, 'two');
  await w.turns(chatId, 3);
  assert.notEqual(w.chat(chatId).runId, run);
  assert.notEqual(w.chat(chatId).agentSession, session);
  const { told, resume, prefaceTold } = w.startOf(chatId);
  assert.deepEqual([resume, prefaceTold], [null, false]);
  assert.match(told!, new RegExp(summary));
  assert.doesNotMatch(told!, /secret detail|The person:/, 'what stands before the line is only to be read');
  assert.deepEqual(w.said(chatId).slice(0, 2), ['> one', 'secret detail'], 'the old words stay');
});

const server = { id: 's', kind: 'command', title: 'npm run dev', since: 1, canStop: true } as const;

test('while something runs in the background the old session cannot go, so a fresh one is refused with the reason, and it goes on as it was', async (t) => {
  const { w, chatId, session } = await begin(t, { ...script, one: [began, person, says('secret detail'), { type: 'background', items: [server] }, used, over] });
  await until('it runs', () => w.chat(chatId).background.length === 1);
  await assert.rejects(w.act({ type: 'fresh', chatId }), { code: 'busy', message: /still runs in the background/ });
  assert.deepEqual([w.chat(chatId).agentSession, w.of(chatId, 'folded').length, w.of(chatId, 'turn').length], [session, 0, 1]);
});

test('what begins in the background while the old session writes it down holds the session too: no line says that a new one begins', async (t) => {
  const { w, chatId, session } = await begin(t, { ...script, [order('handOver')]: [began, person, says(summary), { type: 'background', items: [server] }, over] });
  await w.act({ type: 'fresh', chatId });
  await w.turns(chatId, 2);
  await w.send(chatId, 'two');
  await w.turns(chatId, 3);
  assert.deepEqual([w.chat(chatId).agentSession, w.of(chatId, 'folded').length], [session, 0]);
});

test('it survives a restart before the next message, and what is said after the line is told too when the session is lost', async (t) => {
  const { w, chatId } = await begin(t);
  await w.act({ type: 'fresh', chatId });
  await until('the line stands there', () => w.of(chatId, 'folded').length === 1);
  await w.restart();
  await w.send(chatId, 'two');
  await w.turns(chatId, 3);
  assert.match(w.startOf(chatId).told!, new RegExp(summary));
  w.store.chats.change(chatId, { agentSession: null, runStale: true });
  await w.send(chatId, 'three');
  await w.turns(chatId, 4);
  const { told } = w.startOf(chatId);
  assert.match(told!, new RegExp(`${summary}[\\s\\S]*The person:\\ntwo`));
  assert.doesNotMatch(told!, /secret detail/);
});

test('an agent that cannot write it down any more is followed by one that gets the words; one that was stopped goes on as it was', async (t) => {
  const full = await begin(t, { ...script, [order('handOver')]: [began, person, { ...over, how: 'failed', error: { code: 'full', text: 'Prompt is too long' } } as AgentEvent] });
  await full.w.act({ type: 'fresh', chatId: full.chatId });
  await until('the line stands there', () => full.w.of(full.chatId, 'folded').length === 1);
  await full.w.send(full.chatId, 'two');
  await full.w.turns(full.chatId, 3);
  assert.match(full.w.startOf(full.chatId).told!, /The person:\none[\s\S]*secret detail/);
  assert.doesNotMatch(full.w.startOf(full.chatId).told!, /new session that knows nothing/);

  const stopped = await begin(t, { ...script, [order('handOver')]: [began, person, { step: 'await', command: 'stop' }, { ...over, how: 'stopped' } as AgentEvent] });
  await stopped.w.act({ type: 'fresh', chatId: stopped.chatId });
  await until('it writes', () => stopped.w.chat(stopped.chatId).turnId);
  await assert.rejects(stopped.w.act({ type: 'fresh', chatId: stopped.chatId }), { code: 'busy' });
  await stopped.w.act({ type: 'stop', chatId: stopped.chatId });
  await stopped.w.turns(stopped.chatId, 2);
  assert.deepEqual([stopped.w.of(stopped.chatId, 'folded'), stopped.w.chat(stopped.chatId).agentSession], [[], stopped.session]);
});
