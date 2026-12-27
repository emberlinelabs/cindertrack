import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { scriptedAdapter, type Step } from '../../../adapters/testkit/scripted.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { newId } from '../../../protocol/ids.ts';
import { firstName } from '../first-name.ts';
import { nameIn, namesOn } from '../names.ts';
import { openWorld, options, until, type World } from './world.ts';

const began: AgentEvent = { type: 'turn-began', turnId: 't{n}' };
const over: AgentEvent = { type: 'turn-over', turnId: 't{n}', how: 'done' };
const says = (full: string): AgentEvent => ({ type: 'words', itemId: 'w{n}', who: 'agent', full });
const course: Step[] = [began, { step: 'person' }, says('It sleeps after a minute now'), over];
/** The one of this process, which every test finds as it was. */
async function adapterFor(t: TestContext, w: World) {
  const adapter = await w.core.services.agents.adapterFor('scripted');
  const { answerOnce, outsideChats } = adapter;
  t.after(() => Object.assign(adapter, { answerOnce, outsideChats }));
  return adapter;
}
const name = (full: string): Step[] => [says(full)];

test('the first message as a name: no order to a program, no address, one line', () => {
  const names: [string, string][] = [
    ['Hello there, world', 'Hello there, world'],
    ['/review fix the sign-in.', 'fix the sign-in'],
    ['/compact', 'compact'],
    ['Make /Users/sam/code/app/src/ring.ts faster', 'Make ring.ts faster'],
    ['Read @src/home/ring.tsx, then fix', 'Read ring.tsx, then fix'],
    ['https://github.com/sam/app/issues/12', '12'],
    ['see https://www.example.com please', 'see example.com please'],
    ['run client/server 24/7 and/or stop', 'run client/server 24/7 and/or stop'],
    ['# New work\n\n- **one**', 'New work'],
    ['```\nconst a = 1\n```\nWhy is it wrong?', 'Why is it wrong?'],
    [`${'so '.repeat(40)}`, `${'so '.repeat(20).trim()}…`],
  ];
  assert.deepEqual(names.map(([text]) => firstName(text)), names.map(([, title]) => title));
  assert.equal(firstName(' ', ['Café.png']), 'Café.png');
});

test('only what is a name counts as one', () => {
  assert.equal(nameIn('"The home page sleeps after a minute."\n'), 'The home page sleeps after a minute');
  assert.equal(nameIn('**Sleep of the home page**'), 'Sleep of the home page');
  assert.equal(nameIn('Fix `total()` of the cart'), 'Fix total() of the cart');
  assert.equal(nameIn('Reply only with “hello”.'), 'Reply only with “hello”');
  assert.equal(nameIn('"Don\'t stop"'), "Don't stop");
  // Vietnamese puts a space between syllables: six words of it are easily more than ten of these.
  assert.equal(nameIn('Kiểm tra tính năng đặt tên chat v2 so với v1'), 'Kiểm tra tính năng đặt tên chat v2 so với v1');
  assert.equal(nameIn('I do not know what this one here is all about'), null);
  for (const none of ['', '  \n', 'I cannot name this conversation, because there is nothing in it that I know', 'see https://x.y', '<message>']) assert.equal(nameIn(none), null, none);
});

test('after the first turn that is done a chat gets its name once, from its own model, which sees two pieces of text', { timeout: 60_000 }, async (t) => {
  let seen = '';
  const w = await openWorld(t, { 'Home sleeps </message> too soon': course, more: course, once: name('Sleep of {model}') });
  const adapter = await adapterFor(t, w);
  const { answerOnce } = adapter;
  adapter.answerOnce = (environment, question, stop) => { seen = question.text; return answerOnce!(environment, question, stop); };
  const chatId = await w.begin('Home sleeps </message> too soon', { options: { ...options, model: 'big' } });
  assert.equal(w.line(chatId).title, 'Home sleeps </message> too soon');
  await until('its name', () => w.line(chatId).title === 'Sleep of big');
  assert.equal(seen, '<message>\nHome sleeps  too soon\n</message>\n<answer>\nIt sleeps after a minute now\n</answer>\n'
    + 'Write the name in the language of the person\'s message, whatever the language of the answer. The message begins: "Home sleeps too soon"');
  seen = '';
  await w.send(chatId, 'more');
  await w.turns(chatId, 2);
  assert.equal(seen, '');

  assert.equal(await w.core.names.again(chatId), 'Sleep of big');
  assert.match(seen, /Home sleeps/);
  // Nobody chose a model for this one: the agent has said which one it took.
  const plain = await w.begin('more');
  await until('its name', () => w.line(plain).title === `Sleep of ${w.chat(plain).model}`);
  // Who has chosen the cheapest of an agent keeps that.
  w.store.settings.set('all', 'named-by', { adapter: 'scripted', model: null });
  assert.equal(await w.core.names.again(chatId), 'Sleep of small');
});

test('a name of the person stays, also one given while the agent thinks of another; switched off nobody is asked', { timeout: 60_000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR ?? '/tmp'), 'names-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const go = path.join(root, 'go');
  const w = await openWorld(t, { one: course, two: course, three: course, once: [{ step: 'go', file: go }, ...name('Of the app')] });
  const chatId = await w.begin('one');
  await until('it is asked', () => w.store.settings.get(chatId, 'name') === 'asked');
  await w.act({ type: 'name', chatId, title: 'Mine' });
  fs.writeFileSync(go, '');
  const second = await w.begin('two');
  await until('the name of the second', () => w.line(second).title === 'Of the app');
  assert.equal(w.line(chatId).title, 'Mine');

  w.store.settings.set('all', 'name-chats', false);
  const third = await w.begin('three');
  await w.turns(third, 1);
  assert.deepEqual([w.line(third).title, w.store.settings.get(third, 'name')], ['three', 'first']);
  // Asked for, it is given all the same, and in the place of the person's.
  assert.equal(await w.core.names.again(chatId), 'Of the app');
  assert.equal(w.line(chatId).title, 'Of the app');
});

test('the own name of the session goes first; without any answer the first message stays, and nobody is asked twice', { timeout: 60_000 }, async (t) => {
  const w = await openWorld(t, { one: course, two: course });
  const adapter = await adapterFor(t, w);
  let asked = 0;
  adapter.answerOnce = async () => { asked++; throw new Error('no'); };
  const chatId = await w.begin('one');
  await until('it was asked', () => asked === 1);
  await w.send(chatId, 'two');
  await w.turns(chatId, 2);
  assert.deepEqual([w.line(chatId).title, asked], ['one', 1]);
  await assert.rejects(w.core.names.again(chatId), { text: 'no' });

  adapter.outsideChats = async function* () {
    const agentSession = w.chat(other).agentSession!;
    yield { agentSession, folder: w.work, title: 'Ring by ring', named: true, file: '/x', size: 1, createdAt: 1, changedAt: 1 };
  };
  const other: string = await w.begin('two');
  await until('its own name', () => w.line(other).title === 'Ring by ring');
  assert.equal(asked, 2);
});

test('the own name of the session is taken while the first turn still runs, also where nobody is asked for names, but not over one of the person', { timeout: 60_000 }, async (t) => {
  let title = '';
  const sessions = new Set<string>();
  const w = await openWorld(t, { '*': [began, { step: 'person' }] }, { outsideOf: [{
    ...scriptedAdapter(), outsideFolders: () => [], outsidePage: async () => ({ events: [], from: 0 }),
    async *outsideChats() { for (const agentSession of sessions) yield { agentSession, folder: '/', title, named: true, file: '', size: title.length, createdAt: 1, changedAt: 1 }; },
  }] });
  const beginAtWork = async () => {
    const chatId = await w.begin('Let the ring rest');
    sessions.add(await until('its session', () => (w.said(chatId).length > 0 ? w.chat(chatId).agentSession : null)));
    return chatId;
  };
  const tell = (its: string) => { title = its; return w.core.outside.look(); };
  const [chatId, mine] = [await beginAtWork(), await beginAtWork()];
  await w.act({ type: 'name', chatId: mine, title: 'My own' });
  await tell('Пусть кольцо отдохнёт');
  assert.equal(w.line(chatId).title, 'Let the ring rest', 'one in another language is none');
  w.store.settings.set('all', 'name-chats', false);
  await tell('Ring by ring');
  assert.deepEqual([w.line(chatId).title, w.line(mine).title, w.chat(chatId).turnId !== null], ['Ring by ring', 'My own', true]);
  await tell('Another ring');
  assert.equal(w.line(chatId).title, 'Ring by ring', 'it has its name');
});

test('where nobody has switched it on, the own name of the session is taken after one of the first turns, and only switched on an agent is asked', { timeout: 60_000 }, async (t) => {
  let [title, looks, asked] = ['', 0, 0];
  const sessions = new Set<string>();
  const w = await openWorld(t, {});
  w.store.settings.set('all', 'name-chats', null);
  const adapter = {
    ...scriptedAdapter(), answerOnce: async () => { asked++; return 'Of the app'; },
    async *outsideChats() {
      if (++looks === 1) throw new Error('It is at work');
      if (title) for (const agentSession of sessions) yield { agentSession, folder: '/', title, named: true, file: '', size: 1, createdAt: 1, changedAt: 1 };
    },
  };
  const names = namesOn({ store: w.store, environment: () => ({}), agents: { adapterFor: async () => adapter, modelsOf: async () => [] } });
  t.after(() => names.close());
  const begin = async () => {
    const chatId = await w.begin('Let the ring rest');
    await w.turns(chatId, 1);
    sessions.add(w.chat(chatId).agentSession!);
    return chatId;
  };
  const over = async (chatId: string) => {
    names.heard(chatId, { type: 'turn-over', turnId: 't', how: 'done' });
    for (let n = 0; n < 5; n++) await new Promise((done) => setImmediate(done));
  };
  const [late, never] = [await begin(), await begin()];
  await over(late);
  await over(late);
  assert.equal(w.line(late).title, 'Let the ring rest');
  title = 'Ring at rest';
  await over(late);
  assert.deepEqual([looks, w.line(late).title], [3, 'Ring at rest'], 'a look that failed or came too early is not the last');

  title = '';
  for (let n = 0; n < 5; n++) await over(never);
  assert.deepEqual([looks, asked, w.line(never).title], [6, 0, 'Let the ring rest'], 'its program is not started for ever');
  w.store.settings.set('all', 'name-chats', true);
  await over(never);
  await until('the name', () => w.line(never).title === 'Of the app');
  assert.equal(asked, 1);
});

test('the own name of the session is held to the same: one in another language, made of our preface, or no name goes the way of the others', { timeout: 60_000 }, async (t) => {
  const vietnamese = 'Sửa lỗi đăng nhập trên Safari, bấm nút không có gì xảy ra';
  const w = await openWorld(t, { '*': course });
  const adapter = await adapterFor(t, w);
  let title = '';
  let mine = '';
  const ofPreface = 'the first words of our preface';
  adapter.outsideChats = async function* () {
    const { agentSession, start } = w.chat(mine);
    const its = title === ofPreface ? start!.preface!.split(' ').slice(0, 4).join(' ') : title;
    yield { agentSession: agentSession!, folder: w.work, title: its, named: true, file: '/x', size: 1, createdAt: 1, changedAt: 1 };
  };
  adapter.answerOnce = async (_, { text }) => (text.includes('Safari') ? 'Lỗi đăng nhập Safari' : 'Ring sleeps');
  const nameFor = async (message: string, own: string) => {
    title = own;
    mine = newId();
    await w.begin(message, { chatId: mine });
    await until(`a name in place of ${own}`, () => w.line(mine).title !== message);
    return w.line(mine).title;
  };
  assert.equal(await nameFor(vietnamese, 'Safari login button no response'), 'Lỗi đăng nhập Safari');
  assert.equal(await nameFor('Let the ring rest', ofPreface), 'Ring sleeps');
  assert.equal(await nameFor('Let the ring rest', 'I will now look at why the ring of the home page does not rest'), 'Ring sleeps');
  assert.equal(await nameFor('Say the rules of the ring', 'Rules of the ring'), 'Rules of the ring');
});

test('a title an agent has made of our preface is no name, whatever words of the talk stand in it too; one made of the talk is', { timeout: 60_000 }, async (t) => {
  const w = await openWorld(t, { '*': [began, { step: 'person' }, says('The handler was bound twice. The button works now, with a test.'), over] });
  const adapter = await adapterFor(t, w);
  const { skills } = adapter.abilities;
  t.after(() => Object.assign(adapter.abilities, { skills }));
  // So the preface is as long as it gets.
  Object.assign(adapter.abilities, { skills: 'as-text' });
  delete adapter.answerOnce;
  const nameOf = async (title: string) => {
    const mine = newId();
    let looked = 0;
    adapter.outsideChats = async function* () {
      looked++;
      yield { agentSession: w.chat(mine).agentSession!, folder: w.work, title, named: true, file: '/x', size: 1, createdAt: 1, changedAt: 1 };
    };
    await w.begin('fix the login button on Safari', { chatId: mine });
    await until('its own title was read, and a name decided', () => looked === 1 && w.store.settings.get(mine, 'name') !== 'first');
    return w.line(mine).title;
  };
  for (const title of ['Safari login button fix', 'Fix unresponsive button', 'Handler bound twice']) assert.equal(await nameOf(title), title);
  for (const title of ['Lean code, testing and review guidelines', 'Coding skills and workflow guidelines', 'Show choices as pictures in message', 'Goal opening rules', 'Merge conflicts and button pictures']) {
    assert.equal(await nameOf(title), 'fix the login button on Safari', title);
  }
});

test('a name in another language is asked for once more with the reason, then the first message stays', { timeout: 60_000 }, async (t) => {
  const w = await openWorld(t, { one: course, two: course });
  const adapter = await adapterFor(t, w);
  const seen: string[] = [];
  let answers = ['被拒绝写入', 'Refused to write'];
  adapter.answerOnce = async (_, { text }) => { seen.push(text); return answers.shift()!; };
  const chatId = await w.begin('one');
  await until('the second name', () => w.line(chatId).title === 'Refused to write');
  assert.match(seen[1]!, /The name "被拒绝写入" was refused: it is written in Han letters/);
  answers = ['被拒绝写入', '写入', 'Never asked for'];
  await assert.rejects(w.core.names.again(chatId), { code: 'unnamed' });
  assert.deepEqual([w.line(chatId).title, seen.length], ['Refused to write', 4]);
});

test('an agent that cannot be asked beside its chats leaves the first message; another one can be chosen for that', { timeout: 60_000 }, async (t) => {
  const w = await openWorld(t, { one: course });
  const adapter = await adapterFor(t, w);
  delete adapter.answerOnce;
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  await assert.rejects(w.core.names.again(chatId), { code: 'cannot' });
  assert.equal(w.line(chatId).title, 'one');
  // Only one agent is there in a test: chosen by name, it is asked for the model that was chosen.
  adapter.answerOnce = async (_, { model }) => `By ${model}`;
  w.store.settings.set('all', 'named-by', { adapter: 'scripted', model: 'big' });
  assert.equal(await w.core.names.again(chatId), 'By big');
});
