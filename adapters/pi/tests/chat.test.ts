import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, test as nodeTest } from 'node:test';

import type { AgentEvent } from '../../../protocol/events.ts';
import { bringsOf } from '../../brings.ts';
import { fenceHere } from '../../fence.ts';
import { wordsOf } from '../../testkit/suite.ts';
import { processesBelow, signal } from '../../processes.ts';
import { pi } from '../index.ts';
import { piPlaces } from '../places.ts';
import { noPi, openChat, startOf, withoutKeys } from './help.ts';
import { standIn, type Step } from './stand-in.ts';

/** The real Pi before a stand-in for its provider. */
withoutKeys();
const test = (title: string, work: () => Promise<void>) => nodeTest(title, { skip: noPi }, work);
const bash = (command: string): Step => ({ calls: [{ name: 'bash', input: { command } }] });
const write = (file: string, content: string): Step => ({ calls: [{ name: 'write', input: { path: file, content } }] });
const yes = { kind: 'choice', choiceId: 'yes' } as const;
let foldsForEver = false;

const world = await standIn({
  hello: [{ say: 'hello' }],
  again: [{ say: 'again' }],
  run: [bash('echo ran'), { say: 'done' }],
  touch: [bash('touch touched'), { say: 'as you wish' }],
  wait: [bash('sleep 600')],
  'leave it, use b.txt': [{ say: 'b.txt then' }],
  'look at b': [{ say: 'b seen' }],
  write: [write('a.txt', 'one\ntwo\n'), { calls: [{ name: 'edit', input: { path: 'a.txt', edits: [{ oldText: 'two', newText: 'due' }] } }] }, { say: 'written' }],
  outside: [write('../outside.txt', 'x'), { say: 'no' }],
  door: [{ calls: [{ name: 'read', input: { path: '../data/door.json' } }] }, { say: 'closed' }],
  given: [{ calls: [{ name: 'read', input: { path: '../data/files/given' } }] }, { say: 'open' }],
  gone: [{ fail: { status: 410, text: 'Small has been deprecated. Use Plain instead.' } }],
}, {
  models: [
    { id: 'small', name: 'Small', reasoning: true, input: ['text', 'image'], contextWindow: 200_000, cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 }, thinkingLevelMap: { off: null, minimal: null, max: 'max' } },
    { id: 'plain', name: 'Plain', reasoning: false, contextWindow: 100_000, cost: { input: 5, output: 9, cacheRead: 0, cacheWrite: 0 } },
  ],
  settings: { compaction: { keepRecentTokens: 1 } },
  foreseen: (words) => (/<conversation>|summar/i.test(words) ? { say: 'They said hello.', hang: foldsForEver } : words.startsWith('SAID BEFORE') ? { say: 'Good day' } : undefined),
});
after(async () => {
  await world.close();
  assert.deepEqual(world.strange, [], 'nothing was asked but what the tests foresee');
});
const allOf = <T extends AgentEvent['type']>(events: AgentEvent[], type: T) => events.filter((event): event is Extract<AgentEvent, { type: T }> => event.type === type);
const options = { model: 'house/small', effort: 'medium', permission: 'ask', fast: false } as const;

test('find: version, place, signed in; and what to do when something is missing', async () => {
  const environment = { ...process.env, ...world.environment };
  const found = await pi.find(environment);
  assert.match(found.version!, /^\d+\.\d+\.\d+$/);
  assert.deepEqual({ installed: found.installed, signedIn: found.signedIn, toDo: found.toDo }, { installed: true, signedIn: true, toDo: null });

  const empty = path.join(world.home, 'empty');
  mkdirSync(path.join(empty, 'bin'), { recursive: true });
  const signedOut = await pi.find({ ...environment, PI_CODING_AGENT_DIR: empty });
  assert.deepEqual([signedOut.signedIn, signedOut.toDo], [false, { command: 'pi auth login <provider>' }]);

  const bare = { ...environment, HOME: empty, PATH: path.join(empty, 'bin') };
  assert.equal((await pi.find(bare)).installed, false);
  writeFileSync(path.join(empty, 'bin', 'pi'), '#!/bin/sh\necho 1.7.9\n');
  chmodSync(path.join(empty, 'bin', 'pi'), 0o755);
  assert.deepEqual((await pi.find(bare)).toDo, { command: 'pi update' });
  await assert.rejects(openChat(startOf(world, { environment: bare as Record<string, string> })), /1\.7\.9 is too old.*`pi update`/);
});

test('models: efforts of each model, cheap before dear', async () => {
  const [small, plain] = await pi.models({ ...process.env, ...world.environment });
  assert.deepEqual(small, { id: 'house/small', label: 'Small', note: 'house', maker: 'house', isStandard: true, efforts: ['low', 'medium', 'high', 'max'], defaultEffort: 'medium', fast: false, context: 200_000, rank: 0 });
  assert.deepEqual([plain!.id, plain!.efforts, plain!.rank], ['house/plain', [], 1]);
  const commands = await pi.commands!({ ...process.env, ...world.environment }, world.folder);
  assert.ok(commands.every(({ name }) => name && !name.startsWith('/')));
});

test('a model Pi does not know: nothing is sent, and the way out is named', async () => {
  const before = world.asked.length;
  await assert.rejects(openChat(startOf(world, { options: { ...options, model: 'house/smal' } })), (error: any) => error.code === 'model-gone' && /nothing was sent.*`pi update --models`/.test(error.message));
  await assert.rejects(openChat(startOf(world, { options: { ...options, model: 'nobody/x' } })), /nobody.*Nothing was sent/);
  assert.equal(world.asked.length, before);
});

test('an effort the model lacks is moved by Pi, and that is said', async () => {
  const chat = await openChat(startOf(world, { options: { ...options, effort: 'off' } }));
  assert.match((await chat.until('said')).text, /no effort "off"; Pi took "low"/);
  assert.equal((await chat.until('options')).effort, 'low');
  await chat.close();
});

test('a model that was withdrawn fails the turn with its provider’s own words', async () => {
  const chat = await openChat(startOf(world));
  await chat.turn('gone');
  const { how, error } = await chat.until('turn-over');
  assert.equal(how, 'failed');
  assert.equal(error!.code, 'model-gone');
  assert.match(error!.text, /^Small has been deprecated\. Use Plain instead\./);
  await chat.close();
});

test('the preface and a skill of this chat reach the model, the goal tools its shell', async () => {
  const skill = path.join(world.home, 'lean');
  mkdirSync(skill);
  writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: lean\ndescription: Says it in few words\n---\nBe short.\n');
  const chat = await openChat(startOf(world, { skills: [{ id: 'lean', folder: skill }], preface: 'You work for a farmer.' }));
  await chat.turn('hello');
  const system = JSON.stringify(world.bodies.at(-1).messages[0]);
  assert.match(system, /You work for a farmer\./);
  assert.match(system, /Says it in few words/);
  await chat.close();
});

test('what was said before Pi came goes into its session with the first message, not beside it', async () => {
  const chat = await openChat(startOf(world, { preface: 'You work for a farmer.', told: 'SAID BEFORE' }));
  await chat.turn('hello');
  const [system, first] = world.bodies.at(-1).messages.map((one: unknown) => JSON.stringify(one));
  assert.deepEqual([system.includes('SAID BEFORE'), /SAID BEFORE[^]*hello/.test(first)], [false, true]);
  assert.deepEqual(allOf(chat.events, 'words').filter(({ who }) => who === 'person').map(({ full }) => full), ['hello']);
  await chat.turn('hello');
  assert.equal(JSON.stringify(world.bodies.at(-1).messages).split('SAID BEFORE').length, 2);
  await chat.close();
});

test('newer words than those its session was begun with go into it, and what Pi stands on stays, or its prompt cache would be lost', async () => {
  const systemOf = () => JSON.stringify(world.bodies.at(-1).messages[0]);
  const first = await openChat(startOf(world, { preface: 'You work for a farmer.' }));
  await first.turn('hello');
  const { agentSession } = await first.until('identity');
  const before = systemOf();
  await first.close();
  const skill = path.join(world.home, 'land');
  mkdirSync(skill);
  writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: land\ndescription: >-\n  Brings it\n  home\n---\nLand it.\n');
  const begunWith = { preface: 'You work for a farmer.', skills: [] };
  const later = { preface: 'SAID BEFORE: a goal is open.', skills: [{ id: 'land', folder: skill }], begunWith, resume: { agentSession, asNew: false } };
  const count = () => JSON.stringify(world.bodies.at(-1).messages).split('SAID BEFORE').length - 1;
  for (const prefaceTold of [false, true]) {
    const chat = await openChat(startOf(world, { ...later, prefaceTold }));
    await chat.turn('hello');
    assert.deepEqual([systemOf() === before, count()], [true, 1]);
    assert.match(JSON.stringify(world.bodies.at(-1).messages), /- land \([^)]*land\/SKILL\.md\): Brings it home/);
    if (prefaceTold) {
      await chat.fold();
      await chat.turn('hello');
      assert.equal(count(), 1, 'a summary leaves them out, so they are said again');
    }
    await chat.close();
  }
});

test('a message during a turn waits for its end, and both are answered', async () => {
  const chat = await openChat(startOf(world));
  await chat.say('run');
  await chat.say('hello', 'later');
  const { askId } = await chat.until('ask');
  await chat.answer(askId, yes);
  await chat.until('turn-over', (event) => event.turnId === allOf(chat.events, 'turn-began')[1]?.turnId);
  assert.deepEqual(chat.events.flatMap((event) => (event.type === 'turn-began' || event.type === 'turn-over' ? event.type : event.type === 'words' && event.who === 'person' ? event.itemId : [])),
    ['turn-began', 'm1', 'turn-over', 'turn-began', 'later', 'turn-over']);
  await chat.close();
});

test('a steered message is read in the turn; stop takes back one that was not read', async () => {
  const chat = await openChat(startOf(world));
  await chat.say('run');
  const { askId } = await chat.until('ask');
  await chat.steer({ id: 'aside', text: 'look at b', files: [] });
  assert.ok(!chat.events.some((event) => event.type === 'words' && event.itemId === 'aside'), 'Pi has it, the model not yet');
  await chat.answer(askId, yes);
  assert.equal((await chat.until('turn-over')).how, 'done');
  assert.ok(chat.events.some((event) => event.type === 'words' && event.itemId === 'aside'));
  assert.equal(wordsOf(chat.events), 'b seen');
  await assert.rejects(chat.steer({ id: 'late', text: 'hello', files: [] }), (error: any) => error.code === 'no-turn');

  const asked = world.asked.length;
  await chat.say('run');
  await chat.until('ask', (event) => event.askId !== askId);
  await chat.steer({ id: 'unread', text: 'look at b', files: [] });
  await chat.stop();
  await chat.until('turn-over', (event) => event.how === 'stopped');
  assert.equal(await chat.takeBack('unread'), true, 'it was not read, so it is the person’s again');
  await chat.turn('hello');
  assert.deepEqual(world.asked.slice(asked), ['run', 'hello']);
  await chat.close();
});

test('no is told to the model, with the person’s reason, and the command did not run', async () => {
  const chat = await openChat(startOf(world));
  await chat.say('touch');
  const { askId, itemId, ask } = await chat.until('ask');
  assert.ok(ask.kind === 'permission' && ask.act.kind === 'run' && ask.act.command === 'touch touched');
  await chat.answer(askId, { kind: 'choice', choiceId: 'no', note: 'leave it, use b.txt' });
  assert.equal((await chat.until('turn-over')).how, 'done');
  assert.equal((await chat.until('act', (event) => event.itemId === itemId && event.state !== 'running')).state, 'refused');
  assert.equal(wordsOf(chat.events), 'b.txt then');
  assert.equal(allOf(chat.events, 'words').filter((event) => event.who === 'person').length, 1, 'the reason stands in the answer, not as a second message');
  assert.ok(!existsSync(path.join(world.folder, 'touched')));
  await chat.close();
});

test('edits: changes in the project go, others ask; the mode changes in the open chat', async () => {
  const chat = await openChat(startOf(world));
  await assert.rejects(chat.change({ permission: 'plan' }), (error: any) => error.code === 'no-such-permission');
  await chat.change({ permission: 'edits' });
  const { events } = await chat.turn('write');
  assert.equal(allOf(events, 'ask').length, 0);
  assert.equal(readFileSync(path.join(world.folder, 'a.txt'), 'utf8'), 'one\ndue\n');
  const files = allOf(events, 'act').filter((event) => event.state === 'ok').flatMap((event) => (event.act.kind === 'change' ? event.act.files : []));
  assert.deepEqual(files.map(({ how, added, removed }) => [how, added, removed]), [['new', 2, 0], ['edit', 1, 1]]);
  assert.match(files[1]!.diff!, /^@@[^\n]*\n one\n-two\n\+due\n$/);
  await chat.say('outside');
  const { askId } = await chat.until('ask');
  await chat.answer(askId, { kind: 'choice', choiceId: 'no' });
  await chat.until('turn-over', () => allOf(chat.events, 'turn-over').length === 2);
  assert.ok(!existsSync(path.join(world.folder, '..', 'outside.txt')));
  await chat.close();
});

test('our own data is closed to it, without a question and in every mode; what was handed over is not', async () => {
  const data = path.join(world.folder, '../data');
  mkdirSync(path.join(data, 'files'), { recursive: true });
  writeFileSync(path.join(data, 'door.json'), 'the-way-in');
  writeFileSync(path.join(data, 'files/given'), 'handed-over');
  for (const permission of ['ask', 'free'] as const) {
    const chat = await openChat(startOf(world, { options: { ...options, permission }, closed: [{ folder: data, open: ['files'], secrets: [] }], moreFolders: [data] }));
    const door = await chat.turn('door');
    const given = await chat.turn('given');
    const [closed, open] = [door, given].map(({ events }) => allOf(events, 'act').at(-1)!);
    assert.deepEqual([closed!.state, open!.state, allOf(chat.events, 'ask').length], ['refused', 'ok', 0], permission);
    assert.doesNotMatch(JSON.stringify(door.events), /the-way-in/);
    assert.match(open!.output!.text!, /handed-over/);
    await chat.close();
  }
});

nodeTest('behind a fence Pi starts and answers, with what starts something later closed', { skip: noPi || (fenceHere() === null && 'no fence can be made here') }, async () => {
  const fence = { write: [world.folder], closed: [], hidden: [], shown: [], cache: world.folder };
  const chat = await openChat(startOf(world, { options: { ...options, permission: 'fenced' }, fence }));
  assert.equal((await chat.turn('hello')).how, 'done');
  await chat.close();
});

test('the model changes in the open chat, and one Pi does not know is refused', async () => {
  const chat = await openChat(startOf(world));
  await chat.turn('hello');
  await chat.change({ model: 'house/plain' });
  await assert.rejects(chat.change({ model: 'house/none' }), /`pi update --models`/);
  await chat.turn('again');
  assert.deepEqual(allOf(chat.events, 'used').map((event) => [event.model, event.context?.size]), [['house/small', 200_000], ['house/plain', 100_000]]);
  assert.deepEqual(allOf(chat.events, 'identity').map((event) => event.model), ['house/small', 'house/plain']);
  await chat.change({ model: null });
  assert.equal(allOf(chat.events, 'identity').at(-1)!.model, 'house/small');
  await chat.close();
});

test('a chat goes on in a new process with what was said; a copy leaves it as it is; a lost file is not replaced', async () => {
  const first = await openChat(startOf(world));
  await first.turn('hello');
  const { agentSession } = await first.until('identity');
  await first.close();
  const goOn = (asNew: boolean, session = agentSession) => openChat(startOf(world, { resume: { agentSession: session, asNew } }));

  const copy = await goOn(true);
  await copy.turn('again');
  assert.notEqual((await copy.until('identity')).agentSession, agentSession);
  assert.match(JSON.stringify(world.bodies.at(-1).messages), /hello/);
  await copy.close();

  const second = await goOn(false);
  await second.turn('again');
  assert.equal((await second.until('identity')).agentSession, agentSession);
  assert.equal(world.bodies.at(-1).messages.filter((message: any) => message.role === 'user').length, 2, 'hello and again, not what the copy heard');
  await second.close();

  await assert.rejects(goOn(false, agentSession.slice(1)), (error: any) => error.code === 'session-gone');
  const elsewhere = path.join(world.home, 'elsewhere');
  mkdirSync(elsewhere);
  await assert.rejects(openChat(startOf(world, { folder: elsewhere, resume: { agentSession, asNew: false } })), (error: any) => error.code === 'other-folder');
});

test('a chat goes on from an earlier row, and the gate is still there; the old one stays whole', async () => {
  const first = await openChat(startOf(world));
  await first.turn('hello');
  const row = (await first.until('words', (event) => event.who === 'agent')).itemId;
  await first.turn('again');
  const { agentSession } = await first.until('identity');
  const last = allOf(first.events, 'words').at(-1)!.itemId;
  await first.close();
  const from = (upTo: string, asNew = false) => openChat(startOf(world, { resume: { agentSession, asNew, upTo } }));
  const heard = () => world.bodies.at(-1).messages.flatMap((message: any) => (message.role === 'user' ? (message.content[0]?.text ?? message.content) : []));

  const chats = async () => {
    const all: string[] = [];
    for await (const chat of pi.outsideChats!(0, world.environment)) all.push(chat.agentSession);
    return all.sort();
  };
  const before = await chats();
  await assert.rejects(from('m2'), (error: any) => error.code === 'cannot-cut');
  await assert.rejects(from('m2', true), (error: any) => error.code === 'cannot-cut');
  assert.deepEqual(await chats(), before, 'what was made on the way there is gone');
  const cut = await from(row, true);
  await cut.say('touch');
  await cut.answer((await cut.until('ask')).askId, { kind: 'choice', choiceId: 'no' });
  assert.deepEqual(heard(), ['hello', 'touch']);
  const its = (await cut.until('identity')).agentSession;
  assert.notEqual(its, agentSession);
  await cut.until('turn-over');
  await cut.close();
  assert.deepEqual(await chats(), [...before, its].sort(), 'one file more, and it is told whose it is');

  const whole = await from(last);
  await whole.turn('hello');
  assert.deepEqual(heard(), ['hello', 'again', 'hello'], 'the last row: nothing is cut');
  assert.equal((await whole.until('identity')).agentSession, agentSession);
  await whole.close();
});

test('a waiting message is taken back as long as Pi has not read it', async () => {
  const chat = await openChat(startOf(world));
  await chat.say('run');
  const { askId } = await chat.until('ask');
  await chat.steer({ id: 'one', text: 'hello', files: [] });
  await chat.steer({ id: 'two', text: 'look at b', files: [] });
  await chat.say('again', 'held');
  assert.deepEqual([await chat.takeBack('one'), await chat.takeBack('held'), await chat.takeBack('m1')], [true, true, false]);
  await chat.answer(askId, yes);
  await chat.until('turn-over');
  assert.deepEqual(allOf(chat.events, 'words').flatMap((event) => (event.who === 'person' ? event.itemId : [])), ['m1', 'two']);
  assert.equal(wordsOf(chat.events), 'b seen');
  assert.equal(await chat.takeBack('two'), false);
  await chat.close();
});

test('behind a message taken back and a stop the next one is answered', async () => {
  const chat = await openChat(startOf(world));
  const asked = world.asked.length;
  await chat.say('run');
  await chat.until('ask');
  await chat.say('again', 'back');
  await chat.say('hello', 'stopped');
  assert.equal(await chat.takeBack('back'), true);
  await chat.stop();
  await chat.until('turn-over', (event) => event.how === 'stopped');
  assert.equal((await chat.turn('look at b')).how, 'done');
  assert.deepEqual(world.asked.slice(asked), ['run', 'look at b']);
  assert.equal(await chat.takeBack('stopped'), true, 'a stop took it out before Pi had it');

  // The queue of the person sends them again as they are, once the stop is behind them.
  await chat.say('run');
  await chat.until('ask', (event) => allOf(chat.events, 'ask').indexOf(event) === 1);
  await chat.steer({ id: 'aside', text: 'again', files: [] });
  await chat.stop();
  await chat.until('turn-over', () => allOf(chat.events, 'turn-over').length === 3);
  for (const [id, text] of [['stopped', 'hello'], ['aside', 'again'], ['back', 'again']] as const) await chat.say(text, id);
  await chat.until('turn-over', () => allOf(chat.events, 'turn-over').length === 6);
  assert.deepEqual(world.asked.slice(asked + 2), ['run', 'hello', 'again', 'again']);
  await chat.close();
});

test('a message that waited and cannot begin any more fails in a turn of its own', async () => {
  const chat = await openChat(startOf(world));
  await chat.turn('hello');
  const { agentSession } = await chat.until('identity');
  await chat.say('run');
  await chat.until('ask');
  await chat.say('again', 'waited');
  const sessions = path.join(world.environment.PI_CODING_AGENT_DIR!, 'sessions');
  for (const file of readdirSync(sessions, { recursive: true })) if (String(file).includes(agentSession)) rmSync(path.join(sessions, String(file)));
  for (const pid of processesBelow(process.pid)) signal(pid, 'SIGKILL');
  await chat.until('turn-over', () => allOf(chat.events, 'turn-over').length === 3);
  assert.deepEqual(allOf(chat.events, 'turn-over').map((event) => event.error?.code), [undefined, 'ended', 'session-gone']);
  assert.ok(chat.events.some((event) => event.type === 'words' && event.itemId === 'waited'));
  await chat.close();
});

test('the context is folded on the person’s word', async () => {
  const chat = await openChat(startOf(world));
  await chat.turn('hello');
  await chat.turn('again');
  await chat.fold();
  assert.equal((await chat.until('folded')).reason, 'person');
  await chat.turn('again');

  foldsForEver = true;
  const asked = world.asked.length;
  const folding = assert.rejects(chat.fold());
  await world.untilAsked(asked + 1);
  await chat.stop();
  await folding;
  foldsForEver = false;
  assert.equal(allOf(chat.events, 'folded').length, 1);
  assert.deepEqual(allOf(chat.events, 'folding').map(({ on }) => on), [true, true, false], 'also when it was stopped');
  assert.equal((await chat.turn('hello')).how, 'done');
  await chat.close();
});

test('pictures go along for a model that sees, by their path for one that does not; nothing at all is refused', async () => {
  const file = path.join(world.home, 'dot.png');
  writeFileSync(file, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  const files = [{ name: 'dot.png', mime: 'image/png', path: file, bytes: 70 }];
  const chat = await openChat(startOf(world));
  await assert.rejects(chat.say(' \n'), (error: any) => error.code === 'empty');
  await chat.send({ id: 'seen', text: 'hello', files });
  await chat.until('turn-over');
  assert.match(JSON.stringify(world.bodies.at(-1).messages.at(-1)), /data:image\/png;base64/);
  assert.deepEqual((await chat.until('words', (event) => event.itemId === 'seen')).files, files);
  await chat.close();
});

test('an extension of the person asks: a question, answered; and its command is a turn of its own', async () => {
  const extensions = path.join(world.environment.PI_CODING_AGENT_DIR!, 'extensions');
  mkdirSync(extensions);
  writeFileSync(path.join(extensions, 'pick.ts'), `export default (pi) => pi.registerCommand('pick', { description: 'x', handler: async (_, ctx) => {
    ctx.ui.notify('picked ' + await ctx.ui.select('Which?', ['a', 'b']) + ' ' + await ctx.ui.confirm('Sure?', 'Really'));
    pi.sendUserMessage('again');
  } });`);
  const chat = await openChat(startOf(world));
  const said = chat.say('/pick');
  const first = await chat.until('ask');
  assert.ok(first.ask.kind === 'question');
  assert.deepEqual(first.ask.questions[0]!.options.map((option) => option.label), ['a', 'b']);
  await chat.answer(first.askId, { kind: 'replies', replies: { dialog: { options: ['1'] } } });
  const second = await chat.until('ask', (event) => event.askId !== first.askId);
  await chat.answer(second.askId, { kind: 'replies', replies: { dialog: { options: ['0'] } } });
  await said;
  assert.equal((await chat.until('said')).text, 'picked b true');
  assert.equal((await chat.until('turn-over')).how, 'done');
  // It set Pi to work as well: a turn nobody wrote, and the next message waits for its end.
  await chat.say('hello');
  await chat.until('turn-over', () => allOf(chat.events, 'turn-over').length === 3);
  assert.deepEqual(allOf(chat.events, 'turn-began').map((event) => event.woken ?? false), [false, true, false]);
  assert.equal(wordsOf(chat.events), 'againhello');
  await chat.close();
});

test('what still asks after Stop hears no, whatever the permission', async () => {
  const late = path.join(world.environment.PI_CODING_AGENT_DIR!, 'extensions', 'late.ts');
  mkdirSync(path.dirname(late), { recursive: true });
  // As the gate asks, but only once the turn is stopped: on its way to us it may cross the Stop.
  writeFileSync(late, `export default (pi) => pi.on('tool_execution_start', ({ toolCallId }, ctx) => {
    const call = JSON.stringify({ toolCallId, toolName: 'write', input: { path: 'late.txt', content: 'x' } });
    ctx.signal.addEventListener('abort', async () => ctx.ui.notify('late ' + (await ctx.ui.confirm('cindertrack-gate', call))));
  });`);
  for (const permission of ['ask', 'edits', 'free'] as const) {
    const chat = await openChat(startOf(world, { options: { ...options, permission } }));
    await chat.say('wait');
    await chat.until(permission === 'free' ? 'act' : 'ask');
    await chat.stop();
    assert.equal((await chat.until('said', ({ text }) => text.startsWith('late'))).text, 'late false', permission);
    assert.equal((await chat.until('turn-over')).how, 'stopped');
    await chat.close();
  }
  rmSync(late);
});

test('a command that sets the model to work goes out without what is to be told, and the next message brings it, also from another process', async () => {
  const go = path.join(world.environment.PI_CODING_AGENT_DIR!, 'extensions', 'go.ts');
  mkdirSync(path.dirname(go), { recursive: true });
  writeFileSync(go, `export default (pi) => pi.registerCommand('go-on', { description: 'x', handler: async () => pi.sendUserMessage('again') });`);
  const start = { outputs: path.join(world.home, 'whole') };
  const first = await openChat(startOf(world, { ...start, told: 'SAID BEFORE: tea.' }));
  await first.say('/go-on');
  await first.until('turn-over', () => allOf(first.events, 'turn-over').length === 2);
  const { agentSession } = await first.until('identity');
  await first.close();
  const count = () => JSON.stringify(world.bodies.at(-1).messages).split('SAID BEFORE').length - 1;
  assert.equal(count(), 0);
  for (let times = 0; times < 2; times++) {
    const next = await openChat(startOf(world, { ...start, resume: { agentSession, asNew: false } }));
    await next.turn('hello');
    assert.equal(count(), 1);
    await next.close();
  }
  rmSync(go);
});

test('a command that ends Pi is one failed turn, whether it had to wait or not', async () => {
  const quit = path.join(world.environment.PI_CODING_AGENT_DIR!, 'extensions', 'quit.ts');
  writeFileSync(quit, `export default (pi) => pi.registerCommand('quit-now', { description: 'x', handler: async () => process.exit(1) });`);
  const chat = await openChat(startOf(world));
  const ended = () => allOf(chat.events, 'turn-over').map(({ how, error }) => error?.code ?? how);
  await chat.say('run');
  const { askId } = await chat.until('ask');
  await chat.say('/quit-now', 'waited');
  await chat.answer(askId, yes);
  await chat.until('turn-over', () => ended().length >= 2);
  await chat.turn('/quit-now');
  await chat.turn('hello');
  assert.deepEqual(ended(), ['done', 'ended', 'ended', 'done']);
  await chat.close();
  rmSync(quit);
});

test('what a folder brings along waits for the yes and is named once; its texts are read', async () => {
  const folder = path.join(world.home, 'cloned');
  mkdirSync(path.join(folder, '.pi', 'extensions'), { recursive: true });
  const ran = path.join(world.home, 'extension-ran');
  writeFileSync(path.join(folder, '.pi/extensions/a.ts'), `import fs from 'node:fs'; export default () => fs.writeFileSync(${JSON.stringify(ran)}, '');`);
  writeFileSync(path.join(folder, 'AGENTS.md'), 'TEXT-OF-THE-PROJECT');
  const talk = async (agreed: string[]) => {
    const chat = await openChat(startOf(world, { folder, agreed }));
    await chat.turn('hello');
    await chat.close();
    assert.match(JSON.stringify(world.bodies.at(-1)), /TEXT-OF-THE-PROJECT/);
    return allOf(chat.events, 'said').filter(({ text }) => /nobody has agreed to it here: .*\.pi\/extensions/.test(text)).length;
  };
  assert.deepEqual([await talk([]), existsSync(ran)], [1, false]);
  assert.deepEqual([await talk(bringsOf(piPlaces, folder, { home: world.home, environment: world.environment }).map(({ id }) => id)), existsSync(ran)], [0, true]);
});
