// A chat whose agent has forgotten all of it: what was said stays to be read, and nobody is told of it any more.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import type { Script, Step } from '../../../adapters/testkit/scripted.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { openWorld, until } from './world.ts';

const person: Step = { step: 'person' };
const answers = (word: string, ...more: Step[]): Step[] => [{ type: 'turn-began', turnId: word }, person, { type: 'words', itemId: `w-${word}`, who: 'agent', full: `secret ${word}` }, ...more, { type: 'turn-over', turnId: word, how: 'done' }];
const used: AgentEvent = { type: 'used', input: 1, cacheRead: 1, cacheWritten: 1, output: 1, cacheMs: 3_600_000, context: { used: 900_000, size: 1_000_000 } };
const script: Script = { one: answers('one', used), two: answers('two'), three: answers('three') };

async function begin(t: TestContext, its: Script = script) {
  const w = await openWorld(t, its);
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  return { w, chatId };
}
/** What the agent that began last knows of what was said. */
const knows = (w: Awaited<ReturnType<typeof begin>>['w'], chatId: string) => { const { resume, told } = w.startOf(chatId); return { resume, told: told ?? '' }; };

test('the agent forgets all of it at once, the words stay above a line, and the context counts from nothing', async (t) => {
  const { w, chatId } = await begin(t);
  await w.act({ type: 'clear', chatId });
  assert.deepEqual([w.of(chatId, 'folded').map(({ body }) => body.reason), w.chat(chatId).agentSession, w.line(chatId).context, w.line(chatId).warmUntil], [['cleared'], null, null, null]);
  assert.deepEqual(w.said(chatId).slice(0, 2), ['> one', 'secret one']);
  // Pressed twice it is one line.
  await w.act({ type: 'clear', chatId });
  assert.equal(w.of(chatId, 'folded').length, 1);
  // The core goes down right after it.
  await w.restart();
  await w.send(chatId, 'two');
  await w.turns(chatId, 2);
  assert.deepEqual(knows(w, chatId), { resume: null, told: '' });
  // Its new session lost, it hears what was said since, and no more.
  w.store.chats.change(chatId, { agentSession: null, runStale: true });
  await w.send(chatId, 'three');
  await w.turns(chatId, 3);
  assert.match(knows(w, chatId).told, /The person:\ntwo[\s\S]*secret two/);
  assert.doesNotMatch(knows(w, chatId).told, /one/);
});

test('it is refused while the agent works and while something runs behind it: nothing is stopped unasked', async (t) => {
  const items = [{ id: 'b1', kind: 'command' as const, title: 'npm run dev', since: 1, canStop: true }];
  const { w, chatId } = await begin(t, { ...script, two: answers('two', { step: 'await', command: 'stop' }), one: answers('one', { type: 'background', items } as AgentEvent) });
  await assert.rejects(w.act({ type: 'clear', chatId }), { code: 'busy', text: /background/ });
  assert.equal(w.line(chatId).background.length, 1);
  assert.equal(w.of(chatId, 'folded').length, 0);
  await w.send(chatId, 'two');
  await until('it works', () => w.chat(chatId).turnId);
  await assert.rejects(w.act({ type: 'clear', chatId }), { code: 'busy' });
});

test('back to above the line the words count again, and right below it the agent still knows nothing', async (t) => {
  const { w, chatId } = await begin(t);
  await w.send(chatId, 'two');
  await w.turns(chatId, 2);
  await w.act({ type: 'clear', chatId });
  await w.send(chatId, 'three');
  await w.turns(chatId, 3);
  const [, two, three] = w.of(chatId, 'words').filter(({ body }) => body.who === 'person');
  await w.act({ type: 'go-back', chatId, itemId: three!.itemId, files: false });
  assert.equal(w.of(chatId, 'folded').length, 1);
  await w.send(chatId, 'three');
  await w.turns(chatId, 3);
  assert.deepEqual(knows(w, chatId), { resume: null, told: '' });
  await w.act({ type: 'go-back', chatId, itemId: two!.itemId, files: false });
  assert.equal(w.of(chatId, 'folded').length, 0);
  await w.send(chatId, 'three');
  await w.turns(chatId, 2);
  const { resume, told } = knows(w, chatId);
  assert.equal(resume, null, 'the session after the line never knew them');
  assert.match(told, /secret one/);
});

test('a branch from above the line knows what stands there, one of the whole chat knows nothing', async (t) => {
  const { w, chatId } = await begin(t);
  await w.send(chatId, 'two');
  await w.turns(chatId, 2);
  await w.act({ type: 'clear', chatId });
  const [, two] = w.of(chatId, 'words').filter(({ body }) => body.who === 'person');
  await w.act({ type: 'branch', chatId, itemId: two!.itemId, newChatId: 'branchaaaaaa' });
  await w.act({ type: 'branch', chatId, itemId: null, newChatId: 'branchbbbbbb' });
  assert.deepEqual(w.said('branchbbbbbb').slice(0, 2), ['> one', 'secret one']);
  for (const id of ['branchaaaaaa', 'branchbbbbbb']) {
    await w.send(id, 'three');
    await until(`${id} has answered`, () => w.said(id).includes('secret three'));
  }
  assert.match(knows(w, 'branchaaaaaa').told, /secret one/);
  assert.deepEqual(knows(w, 'branchbbbbbb'), { resume: null, told: '' });
});
