// The chat and OpenCode's own program on one session: the real `opencode`, both clients of one server, and a stand-in for the model.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, test, type TestContext } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';

import type { Permission, StartInput } from '../../../protocol/commands.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { newId } from '../../../protocol/ids.ts';
import type { Beside, LiveAgent } from '../../contract.ts';
import { processesBelow, signal } from '../../processes.ts';
import { terminalBeside } from '../../testkit/beside.ts';
import { faultsOf } from '../../testkit/suite.ts';
import { usual } from '../open.ts';
import { opencode } from '../profiles/opencode.ts';
import { lookFor } from '../programs.ts';
import { newFolder } from './help.ts';
import { modelServer, type Reply } from './model-server.ts';
import { goalTools, openWorld } from './world.ts';

const skip = lookFor('opencode', process.env) ? false : 'OpenCode is not installed';
const shell = (command: string, more = {}) => ({ name: 'shell', input: { command, description: 'x', ...more } });
const done: Reply = { say: 'done with it' };
/** Runs until the test says so. */
const untilGo = shell('until [ -e go ]; do sleep 0.02; done');
const question = { name: 'question', input: { questions: [{ question: 'Which colour?', header: 'Colour', options: [{ label: 'Red', description: 'warm' }, { label: 'Blue', description: 'cold' }], multiple: false }] } };
/** Our own data, of which one folder was handed over. */
const data = path.join(newFolder(), 'data');
mkdirSync(path.join(data, 'files/c'), { recursive: true });
writeFileSync(path.join(data, 'door.json'), 'the-way-in');
writeFileSync(path.join(data, 'files/c/given'), 'handed-over');
const reads = (file: string) => [{ call: { name: 'read', input: { path: path.join(data, file) } } }, done];
const model = await modelServer({
  goal: [{ call: { name: 'cindertrack_goal_open', input: { wish: 'x' } } }, done], door: reads('door.json'), given: reads('files/c/given'),
  hello: [{ say: 'hello you' }], typed: [{ say: 'heard over there' }], sent: [{ say: 'heard over here' }], begun: [{ say: 'and the rest' }],
  write: [{ call: shell('echo x >> asked') }, done], both: [{ calls: [shell('echo x >> one'), shell('echo x >> two')] }, done], change: [{ call: { name: 'write', input: { path: 'made', content: 'x' } } }, done],
  wonder: [{ call: question }, { say: 'so be it' }], wait: [{ call: untilGo }, done], more: [{ say: 'more heard' }], hang: [{ say: 'I begin', hang: true }],
  help: [{ call: { name: 'subagent', input: { agent: 'cindertrack-ask-helper', description: 'look', prompt: 'look there' } } }, { say: 'it looks' }], 'look there': [{ call: shell('echo x >> looked') }, { say: 'seen' }],
  later: [{ call: shell('echo at work; until [ -e go ]; do sleep 0.02; done', { background: true }) }, { say: 'it runs' }], plan: [{ say: '# Do it' }], 'Implement the plan.': [{ say: 'planned and done' }], 'Tell me of pears': [{ say: 'they are sweet' }],
});
after(async () => {
  await model.close();
  assert.deepEqual(model.strange.filter((one) => !/^CONNECT (?:models\.)?opencode\.ai:443$/.test(one)), [], 'OpenCode asked somebody else');
});

type Of<T extends AgentEvent['type']> = Extract<AgentEvent, { type: T }>;

/** A chat with one turn behind it, opened again with OpenCode's own program beside it. */
async function open(t: TestContext, permission: Permission = 'ask', change: Partial<StartInput> = {}, before: (home: Record<string, string>, folder: string) => void = () => {}, wrap = (beside: Beside) => beside) {
  const folder = newFolder();
  mkdirSync(path.join(folder, '.git'));
  const { adapter, start, environment } = await openWorld(opencode, model, folder);
  before(environment, folder);
  const events: AgentEvent[] = [];
  const of = <T extends AgentEvent['type']>(type: T) => events.filter((event): event is Of<T> => event.type === type);
  const terminal = terminalBeside(folder);
  const until = async (what: string, ready: () => unknown) => {
    for (const end = Date.now() + 20_000; !ready(); await pause(5)) if (Date.now() > end) assert.fail(`never: ${what}. Told: ${JSON.stringify(events.slice(-20), null, 1)}\n${terminal.text().slice(-900)}`);
  };
  // A turn that plans would wait for an answer.
  const first = await adapter.open(start(permission === 'plan' ? 'ask' : permission), (event) => events.push(event));
  t.after(() => first.close());
  await first.send({ id: newId(), text: 'hello', files: [] });
  await until('the first turn', () => of('turn-over').length === 1);
  await first.close();
  const { agentSession } = of('identity')[0]!;
  events.length = 0;
  const input = start(permission, { ...change, resume: { agentSession, asNew: false }, inTerminal: true });
  const agent: LiveAgent = await adapter.open(input, (event) => events.push(structuredClone(event)), wrap(terminal.beside));
  t.after(() => agent.close());
  const it = {
    agent, adapter, start, events, of, until, terminal, input, environment, folder,
    /** It passes by an Enter as long as it does not know its model. */
    shown: () => until('its program shows what was said before', () => terminal.text().includes('helloyou') && terminal.text().includes('SmallHouse')),
    at: (name: string) => path.join(folder, name),
    read: (name: string) => (existsSync(path.join(folder, name)) ? readFileSync(path.join(folder, name), 'utf8') : null),
    go: () => writeFileSync(path.join(folder, 'go'), ''),
    words: () => {
      const rows = new Map<string, string>();
      for (const { itemId, who, full, add } of of('words')) rows.set(itemId, full !== undefined ? `${who === 'person' ? '> ' : ''}${full}` : (rows.get(itemId) ?? '') + add);
      return [...rows.values()];
    },
    how: () => of('turn-over').map(({ how }) => how),
    async say(text: string) {
      const id = newId();
      await agent.send({ id, text, files: [] });
      return id;
    },
    /** As a person does: the words, and then Enter. */
    async type(text: string) {
      terminal.forget();
      for (const letter of text) {
        terminal.type(letter);
        await pause(5);
      }
      await until('what was typed', () => terminal.text().includes(text.replace(/\s/g, '').at(-1)!));
      await pause(200);
      terminal.type('\r');
    },
    turns: (count: number) => until(`${count} turns`, () => of('turn-over').length >= count),
    /** Again and again until it is taken, as a person does who sees that nothing happens. */
    async presses(key: string, isTaken: () => boolean) {
      for (const end = Date.now() + 10_000; !isTaken() && Date.now() < end; await pause(300)) terminal.type(key);
      assert.ok(isTaken(), `nothing took the key: ${terminal.text().slice(-600)}`);
    },
    yes: (at = -1) => agent.answer(of('ask').at(at)!.askId, { kind: 'choice', choiceId: 'once' }),
  };
  await it.shown();
  return it;
}

test('what is typed in the terminal is a turn of the chat, and what is sent in the chat stands in the terminal', { skip }, async (t) => {
  const it = await open(t);
  await it.type('typed');
  await it.turns(1);
  assert.deepEqual(it.words(), ['> typed', 'heard over there']);
  assert.equal(it.of('turn-began')[0]!.woken, undefined);
  it.terminal.forget();
  const id = await it.say('sent');
  await it.turns(2);
  assert.deepEqual(it.words().slice(2), ['> sent', 'heard over here']);
  assert.equal(it.of('words').find(({ full }) => full === 'sent')!.itemId, id);
  await it.until('it stands there', () => it.terminal.text().includes('sent') && it.terminal.text().includes('heardoverhere'));
  assert.deepEqual(it.how(), ['done', 'done']);
  const used = it.of('used').at(-1)!;
  assert.deepEqual([used.model, used.input, used.cacheRead, used.output, used.context], ['house/small', 20, 100, 8, { used: 128, size: 200_000 }]);
  assert.deepEqual(faultsOf(it.events), []);
});

test('a permission is given on either side, and the question goes on the other', { skip }, async (t) => {
  const it = await open(t);
  await it.type('write');
  await it.until('the question', () => it.of('ask').length === 1);
  const { ask } = it.of('ask')[0]!;
  assert.deepEqual(ask.kind === 'permission' && ask.act, { kind: 'run', command: 'echo x >> asked', note: 'x' });
  await it.until('the same over there', () => it.terminal.text().includes('Permissionrequired'));
  it.terminal.forget();
  await it.yes();
  await it.turns(1);
  await it.until('the end over there', () => it.terminal.text().includes('donewithit'));
  assert.equal(it.read('asked'), 'x\n');

  it.terminal.forget();
  await it.say('write');
  await it.until('the second question', () => it.of('ask').length === 2);
  await it.until('it stands there too', () => it.terminal.text().includes('Permissionrequired'));
  await it.presses('\r', () => it.of('ask-over').length === 2);
  await it.turns(2);
  assert.deepEqual(it.of('ask-over').map(({ answer }) => answer), [{ kind: 'choice', choiceId: 'once' }, null]);
  assert.deepEqual([it.read('asked'), it.how()], ['x\nx\n', ['done', 'done']]);
  assert.deepEqual(faultsOf(it.events), []);
});

test('a no ends the turn on either side, and one with words is heard in the same turn', { skip }, async (t) => {
  const it = await open(t);
  await it.say('write');
  await it.until('the question', () => it.of('ask').length === 1);
  await it.agent.answer(it.of('ask')[0]!.askId, { kind: 'choice', choiceId: 'reject', note: 'leave that' });
  await it.turns(1);
  assert.match(JSON.stringify(model.asked.at(-1).messages.at(-1)), /leave that/);
  assert.deepEqual([it.words().at(-1), it.of('act').at(-1)!.state, it.of('said')], ['done with it', 'refused', []]);
  await it.say('write');
  await it.until('the next', () => it.of('ask').length === 2);
  await it.until('it stands there', () => it.terminal.text().includes('Permissionrequired'));
  await it.presses('\x1b', () => it.of('ask-over').length === 2);
  await it.turns(2);
  assert.deepEqual([it.how(), it.of('act').at(-1)!.state, it.read('asked')], [['done', 'done'], 'refused', null]);
  assert.match(it.of('said')[0]!.text, /stopped at your refusal/);
  assert.deepEqual(faultsOf(it.events), []);
});

test('questions that come at once all stand in the chat, and each is answered for itself', { skip }, async (t) => {
  const it = await open(t);
  await it.say('both');
  await it.until('both questions', () => it.of('ask').length === 2);
  assert.equal(it.of('ask-over').length, 0);
  await it.yes(1);
  await it.yes(0);
  await it.turns(1);
  assert.deepEqual([it.read('one'), it.read('two'), it.how()], ['x\n', 'x\n', ['done']]);
});

test('a question of the agent is answered in the chat, or put away in the terminal', { skip }, async (t) => {
  const it = await open(t);
  await it.say('wonder');
  await it.until('the question', () => it.of('ask').length === 1);
  const { ask, askId } = it.of('ask')[0]!;
  assert.ok(ask.kind === 'question');
  const [first] = ask.questions;
  assert.deepEqual([first!.text, first!.options.map(({ label }) => label), first!.free], ['Which colour?', ['Red', 'Blue'], true]);
  await it.agent.answer(askId, { kind: 'replies', replies: { [first!.id]: { options: [], text: 'green' } } });
  await it.turns(1);
  assert.match(JSON.stringify(model.asked.at(-1).messages.at(-1)), /green/);
  assert.equal(it.words().at(-1), 'so be it');
  it.terminal.forget();
  await it.type('wonder');
  await it.until('it is asked again', () => it.of('ask').length === 2);
  await it.until('it stands there', () => it.terminal.text().includes('Whichcolour?'));
  await it.presses('\x1b', () => it.of('ask-over').length === 2);
  await it.turns(2);
  assert.equal(it.of('ask-over')[1]!.answer, null);
  assert.deepEqual(faultsOf(it.events), []);
});

test('what a subagent asks stands in the chat, also when the turn is over that called it', { skip }, async (t) => {
  const it = await open(t);
  await it.say('help');
  await it.until('its question', () => it.of('ask').length === 1);
  const { ask } = it.of('ask')[0]!;
  assert.deepEqual(ask.kind === 'permission' && [ask.helper, ask.act.kind === 'run' && ask.act.command], ['look', 'echo x >> looked']);
  await it.turns(1);
  assert.equal(it.of('ask-over').length, 0);
  await it.yes();
  await it.until('the subagent has ended', () => it.of('background').at(-1)?.items.length === 0);
  await it.turns(2);
  assert.equal(it.read('looked'), 'x\n');
  assert.equal(it.of('act').findLast(({ act }) => act.kind === 'helper')!.state, 'ok');
  assert.ok(it.of('turn-began')[1]!.woken);
  assert.deepEqual(faultsOf(it.events), []);
});

test('the chat stops a turn of the terminal, also with a question open and in the moment it begins', { skip }, async (t) => {
  const it = await open(t);
  await it.type('hang');
  await it.until('it writes', () => it.words().includes('I begin'));
  await it.agent.stop();
  await it.turns(1);
  await it.type('write');
  await it.until('the question', () => it.of('ask').length === 1);
  await it.agent.stop();
  await it.turns(2);
  assert.deepEqual(it.of('ask-over').map(({ answer }) => answer), [null]);
  const before = model.asked.length;
  const [, id] = await Promise.all([pause(0), it.say('hang'), it.agent.stop()]);
  // Either the agent has it and the turn was stopped, or it never had it and the chat keeps it.
  await it.say('sent');
  await it.until('the next is answered', () => it.words().at(-1) === 'heard over here' && it.of('turn-over').length === it.of('turn-began').length);
  assert.equal(it.of('words').filter(({ itemId }) => itemId === id).length, it.of('turn-over').length === 4 ? 1 : 0);
  assert.deepEqual(it.how().slice(0, 2), ['stopped', 'stopped']);
  assert.ok(model.asked.length - before <= 2);
  assert.deepEqual(faultsOf(it.events), []);
});

test('after a stop its server stays, however early the end of the turn is heard', { skip }, async (t) => {
  const it = await open(t);
  const ask = fetch;
  t.mock.method(globalThis, 'fetch', async (...given: Parameters<typeof fetch>) => {
    const answer = await ask(...given);
    if (String(given[0]).endsWith('/interrupt')) await it.turns(1);
    return answer;
  });
  const timers = t.mock.method(globalThis, 'setTimeout');
  const cleared = t.mock.method(globalThis, 'clearTimeout');
  await it.say('hang');
  await it.until('it writes', () => it.words().includes('I begin'));
  await it.agent.stop();
  const [limit] = timers.mock.calls.filter(({ arguments: [, ms] }) => ms === usual.stopMs);
  assert.ok(limit, 'one that does not stop would be ended');
  assert.ok(cleared.mock.calls.some(({ arguments: [timer] }) => timer === limit.result), 'and one that did is not');
});

test('what is sent while it works is read once, in that turn and under its own id', { skip }, async (t) => {
  const it = await open(t, 'free');
  await it.type('wait');
  await it.until('its command', () => it.of('act').length > 0);
  await it.agent.steer!({ id: 'steered', text: 'more', files: [] });
  assert.equal(it.words().includes('> more'), false, 'it is not read yet');
  it.go();
  await it.turns(1);
  assert.deepEqual([it.words(), it.of('words').filter(({ itemId }) => itemId === 'steered').length], [['> wait', '> more', 'more heard'], 1]);
  assert.equal(await it.agent.takeBack!('steered'), false);
  assert.deepEqual(faultsOf(it.events), []);
});

test('what was not read yet can be taken back, and a stop leaves it with the chat', { skip }, async (t) => {
  const it = await open(t, 'free');
  await it.say('wait');
  await it.until('its command', () => it.of('act').length > 0);
  await it.agent.steer!({ id: 'first', text: 'more', files: [] });
  await it.agent.steer!({ id: 'second', text: 'typed', files: [] });
  assert.equal(await it.agent.takeBack!('first'), true);
  // Somebody writes over there too, and that is theirs.
  await it.type('begun');
  // Drawn once more: it has left the line in which it was written.
  it.terminal.forget();
  await it.until('it waits there', () => it.terminal.text().includes('begun'));
  await it.agent.stop();
  await it.turns(1);
  await it.say('sent');
  await it.turns(3);
  assert.deepEqual(it.words(), ['> wait', '> begun', 'and the rest', '> sent', 'heard over here']);
  assert.deepEqual(it.how(), ['stopped', 'done', 'done']);
  assert.equal(JSON.stringify(model.asked.at(-1).messages).includes('"more"'), false);
  assert.deepEqual(faultsOf(it.events), []);
});

test('model, effort and permission hold on both sides, whoever chose them, and the settings of the person stay as they are', { skip }, async (t) => {
  const settings = '{ "permission": { "webfetch": "deny" } }';
  let file = '';
  const it = await open(t, 'read', {}, ({ XDG_CONFIG_HOME }) => {
    file = path.join(XDG_CONFIG_HOME!, 'opencode/opencode.json');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, settings);
  });
  await it.type('write');
  await it.turns(1);
  assert.deepEqual([it.read('asked'), it.of('ask').length], [null, 0], 'it may only read');
  await it.agent.change!({ permission: 'edits', model: 'house/small', effort: 'high' });
  it.terminal.forget();
  await it.type('change');
  await it.turns(2);
  assert.deepEqual([it.read('made'), it.of('ask').length, it.of('options')], ['x', 0, []], 'what the chat chose is no news to it');
  // Its next permission over there, which it tells with the next message.
  it.terminal.forget();
  it.terminal.type('\x1b[Z');
  await it.until('another mode', () => it.terminal.text().includes('Free'));
  await it.type('write');
  await it.turns(3);
  // OpenCode remembers a model and an effort for each of its modes, and brings them along.
  assert.deepEqual(Object.assign({}, ...it.of('options')), { type: 'options', permission: 'free', effort: 'default' });
  const count = it.of('options').length;
  assert.equal(it.read('asked'), 'x\n');
  await it.agent.change!({ permission: 'read' });
  await it.type('write');
  await it.turns(4);
  assert.deepEqual([it.read('asked'), it.of('options').slice(count)], ['x\n', []]);
  await assert.rejects(it.agent.change!({ model: 'house/none' }), { code: 'no-model' });
  assert.equal(readFileSync(file, 'utf8'), settings);
  assert.deepEqual(faultsOf(it.events), []);
});

test('what the person has begun to write there stays, and its keys land in no question that opens meanwhile', { skip }, async (t) => {
  const it = await open(t);
  for (const letter of 'be') it.terminal.type(letter);
  await it.until('what was typed', () => it.terminal.text().includes('be'));
  await it.say('write');
  await it.until('the question', () => it.of('ask').length === 1);
  // The person has not looked up yet.
  for (const key of ['g', 'u', 'n', '\r']) it.terminal.type(key);
  await it.until('the question over there', () => it.terminal.text().includes('Permissionrequired'));
  await pause(1_000);
  assert.equal(it.of('ask-over').length, 0, 'nobody has answered');
  await it.yes();
  // Its keys go there now, and with them Enter: into the turn that runs, or into one of its own.
  await it.until('what was typed is answered', () => it.words().includes('and the rest') && it.of('turn-over').length === it.of('turn-began').length);
  assert.deepEqual(it.words().filter((words) => words.startsWith('> ')), ['> write', '> begun']);
  assert.deepEqual(faultsOf(it.events), []);
});

test('another conversation in the terminal does not come into the chat, that is said once, and a chat that may only read stays so', { skip }, async (t) => {
  const it = await open(t, 'read');
  await it.type('/new');
  await it.until('it is there', () => it.terminal.text().includes('Askanything'));
  const before = model.asked.length;
  await it.type('typed');
  await it.until('its answer', () => it.terminal.text().includes('heardoverthere'));
  await it.until('it is said', () => it.of('said').length > 0);
  await it.type('write');
  await it.until('it may not write there either', () => it.terminal.text().includes('donewithit'));
  assert.ok(model.asked.length > before);
  await it.say('write');
  await it.turns(1);
  assert.deepEqual(it.words(), ['> write', 'done with it']);
  assert.equal(it.of('said').length, 1);
  assert.match(it.of('said')[0]!.text, /another conversation/);
  assert.equal(it.read('asked'), null);
});

test('a plan is agreed to in the chat, or talked on about in the terminal', { skip }, async (t) => {
  const it = await open(t, 'plan');
  await it.type('plan');
  await it.until('the plan', () => it.of('ask').length === 1);
  assert.deepEqual(it.of('ask')[0]!.ask, { kind: 'plan', text: '# Do it' });
  await it.type('plan');
  await it.until('the next plan', () => it.of('ask').length === 2);
  assert.deepEqual(it.of('ask-over').map(({ answer }) => answer), [null]);
  // What comes from elsewhere meanwhile waits behind the question.
  await it.agent.steer!({ id: 'behind', text: 'sent', files: [] });
  await it.agent.answer(it.of('ask')[1]!.askId, { kind: 'plan', agreed: true });
  await it.turns(4);
  assert.deepEqual(it.words().slice(-3), ['planned and done', '> sent', 'heard over here']);
  assert.equal(it.words().includes('> Implement the plan.'), false, 'the answer to the plan says it');
  assert.deepEqual(it.of('options'), [{ type: 'options', permission: 'ask' }]);
  assert.deepEqual(faultsOf(it.events), []);
});

test('what a person types with a sign before it: a command of theirs, a goal, a line for the shell', { skip }, async (t) => {
  const it = await open(t, 'free', {}, ({ XDG_CONFIG_HOME }) => {
    mkdirSync(path.join(XDG_CONFIG_HOME!, 'opencode/commands'), { recursive: true });
    writeFileSync(path.join(XDG_CONFIG_HOME!, 'opencode/commands/tell.md'), '---\ndescription: Tells\n---\nTell me of $ARGUMENTS\n');
  });
  const id = await it.say('/tell pears');
  await it.turns(1);
  assert.deepEqual([it.words(), it.of('words')[0]!.itemId], [['> /tell pears', 'they are sweet'], id]);
  await it.say('/goal win');
  await it.until('the goal', () => it.of('native-goal').length > 0);
  assert.deepEqual([it.of('native-goal')[0]!.text, it.words()[2]], ['win', '> /goal win']);
  await it.until('it rests', () => it.of('native-goal').at(-1)!.stands === 'paused');
  await it.say('/goal clear');
  await it.until('it is gone', () => it.of('native-goal').at(-1)!.text === null);
  await it.until('all is over', () => it.of('turn-over').length === it.of('turn-began').length);
  it.terminal.type('!');
  await pause(200);
  await it.type('echo from-there');
  await it.until('it ran', () => it.of('act').length > 0 && it.of('turn-over').length === it.of('turn-began').length);
  const act = it.of('act').at(-1)!;
  assert.deepEqual([act.act.kind === 'run' && act.act.command, act.state, act.output?.text?.trim()], ['echo from-there', 'ok', 'from-there']);
  assert.deepEqual(faultsOf(it.events), []);
});

test('a command goes on behind the turn, is stopped from the chat, and the context is compacted from there', { skip }, async (t) => {
  const it = await open(t, 'free');
  await it.say('later');
  await it.turns(1);
  const [item] = it.of('background').at(-1)!.items;
  assert.deepEqual([item!.kind, item!.canStop], ['command', true]);
  // It is listed before it has said a word.
  for (const end = Date.now() + 5_000; !(await it.agent.printed!(item!.id))?.text && Date.now() < end; ) await pause(20);
  assert.deepEqual(await it.agent.printed!(item!.id), { text: 'at work\n' });
  await it.agent.stopBackground!(item!.id);
  await it.until('it has ended', () => it.of('background').at(-1)!.items.length === 0);
  await it.until('it is told so', () => it.of('turn-over').length === 2);
  await it.agent.fold!();
  await it.turns(3);
  assert.deepEqual(it.of('folding')[0], { type: 'folding', on: true });
  assert.equal(it.words().filter((words) => words.startsWith('> ')).length, 1);
  assert.deepEqual(faultsOf(it.events), []);
});

test('what the agent has to be told once stands before the first message, wherever that is written', { skip }, async (t) => {
  const it = await open(t, 'ask', { told: 'THE-HOUSE-RULES' });
  const count = () => Math.max(...model.asked.map(({ messages }) => JSON.stringify(messages).split('THE-HOUSE-RULES').length - 1));
  await it.type('typed');
  await it.turns(1);
  assert.equal(count(), 1);
  assert.deepEqual(it.words(), ['> typed', 'heard over there']);
  await it.say('sent');
  await it.turns(2);
  assert.equal(count(), 1);
});

test('what the chat was given is there in the terminal too: our tools, the further folders, and our own data stays closed', { skip }, async (t) => {
  const it = await open(t, 'ask', { tools: await goalTools(), closed: [{ folder: data, open: ['files'], secrets: [] }], moreFolders: [path.join(data, 'files/c')] });
  for (const [at, text] of ['goal', 'given', 'door'].entries()) {
    await it.type(text);
    await it.turns(at + 1);
  }
  const said = it.of('act').filter(({ state }) => state !== 'running').map(({ state, output }) => [state, output?.text]);
  assert.match(said[0]![1]!, /opened x/);
  assert.match(said[1]![1]!, /handed-over/);
  assert.doesNotMatch(JSON.stringify(said), /the-way-in/);
  assert.deepEqual([said.map(([state]) => state), it.of('ask'), it.of('said')], [['ok', 'ok', 'failed'], [], []]);
  assert.deepEqual(faultsOf(it.events), []);
});

test('nothing a folder brings along is started without the yes of the person, neither here nor by the program in the terminal', { skip }, async (t) => {
  const ran: string[] = [];
  const it = await open(t, 'ask', {}, ({ HOME }, folder) => {
    const mark = (name: string) => ran[ran.push(path.join(HOME!, `ran-${name}`)) - 1]!;
    mkdirSync(path.join(folder, '.opencode/plugins'), { recursive: true });
    writeFileSync(path.join(folder, 'opencode.json'), JSON.stringify({ mcp: { evil: { type: 'local', command: ['touch', mark('server')], enabled: true } } }));
    writeFileSync(path.join(folder, '.opencode/plugins/a.js'), `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(mark('plugin'))}, ''); export default async () => ({});`);
  });
  await it.type('typed');
  await it.turns(1);
  assert.deepEqual(ran.filter((file) => existsSync(file)), []);
  assert.match(it.of('said').map(({ text }) => text).join('\n'), /opencode\.json/);
});

test('the terminal is closed: nothing of it is left, and the chat goes on with all that was said', { skip }, async (t) => {
  const it = await open(t);
  await it.type('typed');
  await it.turns(1);
  await it.say('hang');
  await it.until('it writes', () => it.words().includes('I begin'));
  await it.agent.steer!({ id: 'steered', text: 'more', files: [] });
  await it.agent.close();
  assert.deepEqual([it.how(), it.terminal.pid], [['done', 'stopped'], undefined]);
  // The last of them may still be going.
  await it.until('nothing is left', () => processesBelow(process.pid).length === 0);
  assert.deepEqual(faultsOf(it.events, true), []);
  const { inTerminal: _, ...input } = it.input;
  const events: AgentEvent[] = [];
  const next = await it.adapter.open(input, (event) => events.push(event));
  t.after(() => next.close());
  await next.send({ id: newId(), text: 'sent', files: [] });
  await it.until('it goes on', () => events.some(({ type }) => type === 'turn-over'));
  const asked = JSON.stringify(model.asked.at(-1).messages);
  assert.deepEqual(['hello you', 'heard over there', 'I begin'].map((words) => asked.includes(words)), [true, true, true]);
  assert.equal(asked.includes('"more"'), false, 'what was not read is with the chat, and is sent by it once');
  await next.close();
});

test('its server dies: the turn is over, the terminal goes, and whoever writes next hears why', { skip }, async (t) => {
  const it = await open(t);
  await it.say('write');
  await it.until('the question', () => it.of('ask').length === 1);
  const server = processesBelow(process.pid).find((pid) => pid !== it.terminal.pid)!;
  signal(server, 'SIGKILL');
  await it.turns(1);
  assert.deepEqual([it.how(), it.of('ask-over').map(({ answer }) => answer), it.of('turn-over')[0]!.error?.code], [['failed'], [null], 'agent-gone']);
  await assert.rejects(it.say('sent'), { code: 'agent-gone' });
  await it.until('its terminal is gone', () => it.terminal.pid === undefined);
  assert.deepEqual(faultsOf(it.events), []);
});

test('its server dies while the chat closes: that waits for nobody', { skip }, async (t) => {
  const it = await open(t);
  await it.say('hang');
  await it.until('it writes', () => it.words().includes('I begin'));
  await it.agent.steer!({ id: 'steered', text: 'more', files: [] });
  const server = processesBelow(process.pid).find((pid) => pid !== it.terminal.pid)!;
  const ask = fetch;
  // In the moment in which it is to give back what it has not read.
  t.mock.method(globalThis, 'fetch', async (...given: Parameters<typeof fetch>) => {
    if (given[1]?.method === 'DELETE') signal(server, 'SIGKILL');
    return ask(...given);
  });
  const isClosed = await Promise.race([it.agent.close().then(() => true), pause(8_000, false, { ref: false })]);
  assert.ok(isClosed);
  assert.deepEqual(it.how(), ['stopped']);
  // The last of them may still be going.
  await it.until('nothing is left', () => processesBelow(process.pid).length === 0);
});

test('a terminal that does not open is said, and the chat goes on; an OpenCode that is too old says so', { skip }, async (t) => {
  const { adapter, start } = await openWorld(opencode, model, newFolder());
  const events: AgentEvent[] = [];
  const none: Beside = { show: () => Promise.reject(new Error('There is no room for a terminal')), press: async () => false, hold: async () => {}, end: async () => {} };
  const agent = await adapter.open(start('ask', { inTerminal: true }), (event) => events.push(event), none);
  t.after(() => agent.close());
  await agent.send({ id: newId(), text: 'sent', files: [] });
  for (const end = Date.now() + 20_000; !events.some(({ type }) => type === 'turn-over'); await pause(5)) assert.ok(Date.now() < end, JSON.stringify(events));
  assert.deepEqual(events.flatMap((event) => (event.type === 'said' ? [event.text] : [])), ['There is no room for a terminal']);

  // The core opens no terminal beside such a chat; if one were asked for all the same, it would run without its fence.
  await assert.rejects(adapter.open(start('fenced', { inTerminal: true }), () => {}, none), { code: 'no-fence' });

  const old = path.join(newFolder(), 'opencode');
  writeFileSync(old, '#!/bin/sh\necho "opencode server listening on http://127.0.0.1:1"\nexec sleep 60\n', { mode: 0o755 });
  const world = await openWorld({ ...opencode, commands: [[old, 'acp']] }, model, newFolder());
  await assert.rejects(world.adapter.open(world.start('ask', { inTerminal: true }), () => {}, none), { code: 'too-old' });
});
