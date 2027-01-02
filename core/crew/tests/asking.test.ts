import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import type { Permission } from '../../../protocol/commands.ts';
import type { Way } from '../../../protocol/goals.ts';
import { orderIn } from '../../../protocol/orders.ts';
import { helperIn, unbegunIn } from '../../../protocol/tool-answers.ts';
import { options, until } from '../../chats/tests/world.ts';
import { levels } from '../../goals/levels.ts';
import { widened } from '../asking.ts';
import { began, crewWorld, over, person } from './world.ts';

const { delegation: off } = levels.saver;

test('one more agent is let in beside those that may help already, and a chat that had none has its own agent with it', () => {
  assert.equal(widened({ ...off, how: 'same' }, 'fox', 'fox'), null);
  assert.equal(widened({ ...off, how: 'any' }, 'fox', 'owl'), null, 'nobody is asked where any may help');
  assert.deepEqual(widened(off, 'fox', 'fox'), { ...off, how: 'same' });
  const both = [{ adapter: 'fox', upTo: null }, { adapter: 'owl', upTo: null }];
  assert.deepEqual(widened(off, 'fox', 'owl'), { ...off, how: 'chosen', providers: both });
  assert.deepEqual(widened({ ...off, how: 'same' }, 'fox', 'owl'), { ...off, how: 'chosen', providers: both });
  const capped = { ...off, how: 'chosen' as const, providers: [{ adapter: 'owl', upTo: 'small' }] };
  assert.equal(widened(capped, 'fox', 'owl'), null, 'its dearest model stays as the person set it');
  assert.deepEqual(widened(capped, 'fox', 'fox')!.providers, [...capped.providers, { adapter: 'fox', upTo: null }]);
});

/** A chat of the level that has no helpers, as every chat is at first. */
async function frugal(t: TestContext, way: Partial<Way> = { level: 'saver' }) {
  const c = await crewWorld(t);
  c.w.core.settings.change('all', way);
  const chatId = await c.lead();
  const open = () => c.w.store.asks.listOpen().filter((one) => one.chatId === chatId);
  const text = () => {
    const { ask } = open()[0]!;
    assert.ok(ask.kind === 'question' && ask.from === 'app');
    return ask.questions[0]!;
  };
  const press = (option: string) => c.w.act({ type: 'answer', chatId, askId: open()[0]!.askId, answer: { kind: 'replies', replies: { go: { options: [option] } } } });
  const say = (what: 'yes' | 'no') => press(text().options[what === 'yes' ? 0 : 1]!.id);
  return { ...c, chatId, open, text, press, say, way: () => c.w.core.settings.ofChat(chatId, 'p') };
}

test('where helpers are off the person is asked once for all of them, and with their yes the chat has another level and they begin by themselves', async (t) => {
  const c = await frugal(t);
  const first = await c.call(c.chatId, 'helper_start', { task: 'quick', name: 'reader', model: 'small' });
  assert.deepEqual([first.ok, /^"reader" \(\w{12}\) has not begun: the person is asked first/.test(first.text)], [true, true], first.text);
  assert.deepEqual([unbegunIn(first.text), helperIn(first.text)?.length], ['reader', 12], 'the chat shows it by these words');
  const again = [await c.call(c.chatId, 'helper_start', { task: 'long', name: 'breaker' }), await c.call(c.chatId, 'helper_start', { task: 'long', name: 'breaker' })];
  assert.equal(again[0]!.text, again[1]!.text);
  assert.equal(c.open().length, 1);
  assert.match(c.text().text, /^The agent wants to call 2 subagents\n- reader: Scripted, .*\n- breaker: Scripted.*\n\nThis chat is on Frugal/);
  assert.deepEqual(c.text().options.map(({ label }) => label), ['Change to Balanced', 'No, work alone']);
  assert.deepEqual([c.helpers(c.chatId).length, c.way().level], [0, 'saver']);

  await c.w.restart();
  await c.say('yes');
  assert.deepEqual(c.helpers(c.chatId).map(({ name }) => name).sort(), ['breaker', 'reader']);
  for (const { id, name } of c.helpers(c.chatId)) assert.ok([first, again[0]!].some(({ text }) => text.startsWith(`"${name}" (${id})`)), 'under the id it was told of');
  assert.deepEqual([c.way().level, c.way().delegation.how, c.w.core.settings.of('p').level], ['balanced', 'same', 'saver'], 'this chat alone');
  assert.equal(c.w.chat(c.helpers(c.chatId).find(({ name }) => name === 'reader')!.id).options.model, 'small');
  assert.deepEqual([c.open().length, c.w.chat(c.chatId).runStale || c.w.chat(c.chatId).runOver, c.w.chat(c.chatId).start?.toolNames], [0, true, []], 'its next process has the helpers of its own agent too');
  assert.match((await c.call(c.chatId, 'helper_start', { task: 'quick' })).text, /\(\w{12}\)/, 'and is not asked again');
  c.go('lead');
  await until('the end of the quick one', () => c.told(c.chatId).some((told) => /The quick one is done/.test(told)));
  c.go('long');
});

test('with nothing added and helpers off the mode of the chat says whether the person is asked', async (t) => {
  const c = await frugal(t, { level: 'plain', delegation: off });
  const { options: its } = c.w.chat(c.chatId);
  const begins = async (permission: Permission) => {
    c.w.store.chats.change(c.chatId, { options: { ...its, permission } });
    return !/the person is asked first/.test((await c.call(c.chatId, 'helper_start', { task: `quick ${permission}`, name: permission })).text);
  };
  for (const permission of ['fenced', 'auto', 'free'] as const) assert.equal(await begins(permission), true, permission);
  assert.deepEqual([c.open().length, c.helpers(c.chatId).length, c.w.core.settings.helpersOf(c.chatId, 'p').how], [0, 3, 'off'], 'the setting stays');
  for (const permission of ['read', 'plan', 'ask', 'edits'] as const) assert.equal(await begins(permission), false, permission);
  assert.deepEqual([c.open().length, c.helpers(c.chatId).length], [1, 3]);
  c.go('lead');
});

/** A chat with nothing added and helpers off, whose mode can be changed. `asks`: the call put a card, or added to it. */
async function left(t: TestContext, way: Partial<Way> = { delegation: off }) {
  const c = await frugal(t, { level: 'plain', ...way });
  const mode = (permission: Permission) => c.w.store.chats.change(c.chatId, { options: { ...c.w.chat(c.chatId).options, permission } });
  const start = async (input: object) => (await c.call(c.chatId, 'helper_start', input)).text;
  const asks = async (input: object) => /the person is asked first/.test(await start(input));
  return { ...c, mode, start, asks };
}

test('one begun without a question goes on by its id, and by nobody once the mode asks', async (t) => {
  const c = await left(t);
  c.mode('auto');
  await c.start({ task: 'quick', name: 'one' });
  await until('its end', () => c.w.store.helpers.ofParent(c.chatId)[0]?.state === 'ended');
  await c.start({ to: 'one', task: 'long' });
  assert.deepEqual(c.w.store.helpers.ofParent(c.chatId).map(({ name, run }) => [name, run]), [['one', 2]]);
  c.mode('ask');
  assert.match(await c.start({ to: 'one', task: 'more' }), /switched helpers off/);
  c.go('long');
  c.go('lead');
});

test('a no holds until the person writes, and a card that stands is waited for, whatever the mode is by now', async (t) => {
  const c = await left(t);
  c.mode('ask');
  assert.equal(await c.asks({ task: 'quick', name: 'one' }), true);
  c.mode('auto');
  assert.equal(await c.asks({ task: 'quick', name: 'one' }), true);
  assert.equal(c.helpers(c.chatId).length, 0);
  await c.say('no');
  assert.match(await c.start({ task: 'quick', name: 'two' }), /does not want other agents/);
  assert.equal(c.helpers(c.chatId).length, 0);
  c.go('lead');
});

test('switched off while its agent has all the tools, a chat is asked in every mode', async (t) => {
  const c = await left(t, { delegation: { ...off, how: 'any' } });
  c.w.core.settings.change('all', { delegation: off });
  c.mode('free');
  assert.equal(await c.asks({ task: 'quick', name: 'one' }), true);
  c.go('lead');
});

test('behind a fence the person is asked about a helper that would have none', async (t) => {
  const c = await left(t);
  c.mode('fenced');
  c.w.store.settings.set('all', 'presets', [{ id: 'p1', name: 'Loose', note: '', adapter: 'scripted', model: 'small', effort: null, permission: 'edits' }]);
  assert.equal(await c.asks({ task: 'quick', name: 'loose' }), true);
  c.go('lead');
});

test('with nothing added and helpers off the person is asked too, and with their yes the level stays', async (t) => {
  const c = await frugal(t, { level: 'plain', delegation: off });
  c.w.store.chats.change(c.chatId, { options: { ...c.w.chat(c.chatId).options, permission: 'ask' } });
  assert.ok(c.w.chat(c.chatId).start!.toolNames.includes('helper_start'));
  assert.match((await c.call(c.chatId, 'helper_start', { task: 'quick', name: 'reader' })).text, /the person is asked first/);
  assert.match(c.text().text, /- reader: Scripted.*\n\nSubagents are switched off here\. Allow them in this chat\?$/);
  assert.equal(c.helpers(c.chatId).length, 0);
  await c.say('yes');
  assert.deepEqual([c.helpers(c.chatId).map(({ name }) => name), c.way().level, c.w.core.settings.of('p').delegation.how], [['reader'], 'plain', 'off']);
  c.go('lead');
});

test('the several agents of a preset are one question, and one yes begins them all', async (t) => {
  const c = await frugal(t);
  const its = { adapter: 'scripted', model: 'small', effort: null, permission: 'ask' as const };
  c.w.store.settings.set('all', 'presets', [{ id: 'p1', name: 'Review', note: '', ...its, others: [{ ...its, model: 'big' }] }]);
  const first = await c.call(c.chatId, 'helper_start', { task: 'quick', name: 'review' });
  assert.match(first.text, /^"review" \(\w{12}\), "review-2" \(\w{12}\) have not begun: the person is asked first/);
  assert.equal((await c.call(c.chatId, 'helper_start', { task: 'quick', name: 'review' })).text, first.text);
  assert.match(c.text().text, /^The agent wants to call 2 subagents\n- review: Scripted, .*\n- review-2: Scripted/);
  await c.say('yes');
  assert.deepEqual(c.helpers(c.chatId).map(({ name, id }) => [name, c.w.chat(id).options.model]).sort(), [['review', 'small'], ['review-2', 'big']]);
  c.go('lead');
});

test('a preset the person names begins without a question also where helpers are off, once, and only that one', async (t) => {
  const c = await crewWorld(t, { permission: 'ask', script: { '@review this': [began, person, { step: 'go', file: '$SIGNALS/second' }, over] } });
  c.w.core.settings.change('all', { level: 'plain', delegation: off });
  const its = { adapter: 'scripted', model: 'small', effort: null, permission: 'ask' as const };
  c.w.store.settings.set('all', 'presets', [{ id: 'p1', name: 'Review', note: '', ...its, others: [{ ...its, model: 'big' }] }, { id: 'p2', name: 'Other', note: '', ...its }]);
  const chatId = await c.lead();
  const has = () => c.w.chat(chatId).start!.toolNames.includes('helper_start');
  // As an older version began it.
  c.w.store.chats.change(chatId, { start: { ...c.w.chat(chatId).start!, toolNames: [] } });

  // Into the turn that runs: its agent cannot get the tool any more, so the message waits for the next one.
  await c.w.act({ type: 'steer', chatId, message: { id: 'mmmmmmmmmmmm', text: '@review this', files: [] } });
  assert.equal(c.w.store.outbox.next(chatId)?.id, 'mmmmmmmmmmmm');
  c.go('lead');
  await until('the next process has the tool', has);
  await until('the message is there', () => c.w.of(chatId, 'words').some(({ body }) => body.who === 'person' && body.text === '@review this'));

  await until('its turn', () => c.w.chat(chatId).turnId);
  assert.match((await c.call(chatId, 'helper_start', { task: 'quick', name: 'other' })).text, /the person is asked first/);
  assert.equal(c.helpers(chatId).length, 0);
  await c.start(chatId, { task: 'quick', name: 'review' });
  assert.deepEqual(c.helpers(chatId).map(({ name }) => name).sort(), ['review', 'review-2']);
  assert.equal(c.w.core.settings.helpersOf(chatId, 'p').how, 'off', 'the setting stays');
  assert.match((await c.call(chatId, 'helper_start', { task: 'again', name: 'review' })).text, /the person is asked first/);
  c.go('second');
});

test('a preset named while the agent works begins in that turn, without a question', async (t) => {
  const c = await frugal(t, { level: 'plain', delegation: off });
  c.w.store.settings.set('all', 'presets', [{ id: 'p1', name: 'Review', note: '', adapter: 'scripted', model: 'small', effort: null, permission: 'ask' }]);
  const { turnId } = c.w.chat(c.chatId);
  await c.w.act({ type: 'steer', chatId: c.chatId, message: { id: 'mmmmmmmmmmmm', text: '@review this', files: [] } });
  await until('the message went to the agent', () => c.w.store.outbox.next(c.chatId) === null);
  await c.start(c.chatId, { task: 'quick', name: 'review' });
  assert.deepEqual([c.w.chat(c.chatId).turnId, c.open().length, c.helpers(c.chatId).map(({ name }) => name)], [turnId, 0, ['review']]);
  c.go('lead');
});

test('the yes of a name holds for the turn its message began, neither before it nor after, and a schedule gives none', async (t) => {
  const turn = (name: string) => [began, person, { step: 'go' as const, file: `$SIGNALS/${name}` }, over];
  const c = await crewWorld(t, { script: { '@review one': turn('one'), '@review two': turn('two'), 'alone now': turn('three'), '@review by itself': turn('four') } });
  c.w.core.settings.change('all', { level: 'plain', delegation: off });
  c.w.store.settings.set('all', 'presets', [{ id: 'p1', name: 'Review', note: '', adapter: 'scripted', model: 'small', effort: null, permission: 'ask' }]);
  const chatId = await c.w.begin('@review one', { options });
  const inTurn = (text: string) => until(text, () => c.w.chat(chatId).turnId && c.w.of(chatId, 'words').findLast(({ body }) => body.who === 'person')?.body.text === text);
  const asks = async (task: string) => /the person is asked first/.test((await c.call(chatId, 'helper_start', { task, name: 'review' })).text);
  await inTurn('@review one');
  await c.start(chatId, { task: 'quick', name: 'review' });
  await c.w.send(chatId, '@review two');
  assert.equal(await asks('while the next one waits'), true);

  c.go('one');
  await inTurn('@review two');
  c.go('two');
  await until('its end', () => !c.w.chat(chatId).turnId);
  await c.w.send(chatId, 'alone now');
  await inTurn('alone now');
  assert.equal(await asks('the turn it was meant for is over'), true);

  c.w.store.outbox.add(chatId, { id: 'ssssssssssss', text: '@review by itself', files: [] }, Date.now());
  c.go('three');
  await inTurn('@review by itself');
  assert.ok(c.w.chat(chatId).start!.toolNames.includes('helper_start'));
  assert.equal(await asks('of a schedule'), true);
  assert.equal(c.helpers(chatId).length, 1);
  c.go('four');
});

test('a yes that was meant for fewer helpers than are wanted by now lets none begin', async (t) => {
  const c = await frugal(t);
  await c.call(c.chatId, 'helper_start', { task: 'quick', name: 'reader' });
  const seen = c.text().options[0]!.id;
  await c.call(c.chatId, 'helper_start', { task: 'long', name: 'breaker' });
  await assert.rejects(c.press(seen), { code: 'ask-gone' });
  assert.deepEqual([c.helpers(c.chatId).length, c.open().length], [0, 1], 'it is still asked, for both');
  await c.say('yes');
  assert.equal(c.helpers(c.chatId).length, 2);
  for (const name of ['lead', 'long']) c.go(name);
});

test('with their no the agent is told to do it alone and does not ask again until the person has written', async (t) => {
  const c = await frugal(t);
  await c.call(c.chatId, 'helper_start', { task: 'quick' });
  await c.say('no');
  assert.deepEqual([c.helpers(c.chatId).length, c.way().level], [0, 'saver']);
  const again = await c.call(c.chatId, 'helper_start', { task: 'quick' });
  assert.deepEqual([again.ok, /does not want other agents/.test(again.text), c.open().length], [false, true, 0]);
  c.go('lead');
  await until('what it is told', () => c.told(c.chatId).some((told) => orderIn(told)?.key === 'noHelpers'));
  await c.w.send(c.chatId, 'long');
  await until('what the person wrote', () => c.w.of(c.chatId, 'words').some(({ body }) => body.who === 'person' && body.text === 'long') && c.w.chat(c.chatId).turnId);
  assert.equal((await c.call(c.chatId, 'helper_start', { task: 'quick' })).ok, true);
  assert.equal(c.open().length, 1);
});

test('an agent that is not among those the person chose is asked for too, and the level stays', async (t) => {
  const c = await frugal(t, { delegation: { ...off, how: 'chosen', providers: [{ adapter: 'claude', upTo: null }] } });
  await c.call(c.chatId, 'helper_start', { task: 'quick', provider: 'Scripted' });
  assert.match(c.text().text, /This chat may not call that agent yet/);
  assert.deepEqual(c.text().options.map(({ label }) => label), ['Allow', 'No, work alone']);
  const { level } = c.way();
  await c.say('yes');
  assert.deepEqual([c.helpers(c.chatId).length, c.way().level, c.way().delegation.providers.map(({ adapter }) => adapter)], [1, level, ['claude', 'scripted']]);
});

test('a chat begun with a level of its own has the helpers of that level, whatever its project has', async (t) => {
  const c = await crewWorld(t);
  c.w.core.settings.change('all', { level: 'saver' });
  const chatId = await c.w.begin('lead', { level: 'balanced' });
  await until('its turn', () => c.w.chat(chatId).turnId);
  await c.start(chatId, { task: 'quick' });
  assert.equal(c.helpers(chatId).length, 1);
});

test('switching helpers off for the project ends them in a chat that has nothing of its own', async (t) => {
  const c = await crewWorld(t);
  const chatId = await c.lead();
  const id = await c.start(chatId, { task: 'long' });
  c.w.core.settings.change('all', { level: 'saver' });
  assert.match((await c.call(chatId, 'helper_start', { task: 'more', to: id })).text, /switched helpers off/);
  assert.match((await c.call(chatId, 'helper_start', { task: 'quick' })).text, /has not begun: the person is asked first/);
});
