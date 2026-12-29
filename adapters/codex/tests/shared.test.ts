// The chat and Codex's own program on one thread: the real `codex`, both clients of one server, and a stand-in for the model.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { after, test, type TestContext } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';

import type { AgentOptions, StartInput } from '../../../protocol/commands.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { newId } from '../../../protocol/ids.ts';
import type { LiveAgent } from '../../contract.ts';
import { processesBelow } from '../../processes.ts';
import { terminalBeside } from '../../testkit/beside.ts';
import { faultsOf } from '../../testkit/suite.ts';
import { codex } from '../index.ts';
import { codexIn } from '../server.ts';
import { command, standIn } from './stand-in.ts';

const skip = codexIn(process.env) ? false : 'Codex is not installed';
const asks = [{ calls: [command('echo x > asked.txt', { sandbox_permissions: 'require_escalated', justification: 'I must' })] }, { words: 'done with it' }];
const model = await standIn({
  hello: [{ words: 'hello you' }], typed: [{ words: 'heard over there' }], sent: [{ words: 'heard over here' }], write: asks,
  long: [{ calls: [command('sleep 600', { yield_time_ms: 30_000 })] }], more: [{ words: 'more heard' }],
  plan: [{ words: '<proposed_plan>\n# Do it\n</proposed_plan>' }], 'Implement the plan.': [{ words: 'planned and done' }],
});
after(async () => {
  await model.close();
  // Its own program looks for news of its maker by itself, as it does for everybody.
  assert.deepEqual(model.elsewhere.filter((one) => !/^CONNECT (raw\.githubusercontent|ab\.chatgpt)\.com:443$/.test(one)), [], 'Codex asked somebody else');
});

type Of<T extends AgentEvent['type']> = Extract<AgentEvent, { type: T }>;
const options: AgentOptions = { model: null, effort: null, permission: 'ask', fast: false };

/** A chat with one turn behind it, opened again with Codex's own program beside it. */
async function open(t: TestContext, change: Partial<StartInput> = {}) {
  const { folder, environment, root } = model.home('[notice.model_migrations]\n"gpt-5.5" = "gpt-6-sol"');
  const input: StartInput = { chatId: 'c', adapter: 'codex', folder, options, resume: null, skills: [], helpers: false, tools: null, preface: null, moreFolders: [], environment, scratch: path.join(root, 'scratch'), ...change };
  const events: AgentEvent[] = [];
  const of = <T extends AgentEvent['type']>(type: T) => events.filter((event): event is Of<T> => event.type === type);
  const until = async (what: string, ready: () => unknown) => {
    for (const end = Date.now() + 20_000; !ready(); await pause(5)) if (Date.now() > end) assert.fail(`never: ${what}. Told: ${JSON.stringify(events.slice(-20), null, 1)}\n${terminal.text().slice(-600)}`);
  };
  const terminal = terminalBeside(folder);
  const first = await codex.open({ ...input, options }, (event) => events.push(event));
  await first.send({ id: newId(), text: 'hello', files: [] });
  await until('the first turn', () => of('turn-over').length === 1);
  await first.close();
  const { agentSession } = of('identity')[0]!;
  events.length = 0;
  const agent: LiveAgent = await codex.open({ ...input, resume: { agentSession, asNew: false }, inTerminal: true }, (event) => events.push(structuredClone(event)), terminal.beside);
  t.after(() => agent.close());
  await until('its program shows what was said before', () => terminal.text().includes('helloyou'));
  // It draws once more when it has all its settings, and takes keys from then on.
  await until('its line', () => terminal.text().includes('Askyou') || /›/.test(terminal.text()));
  const it = {
    agent, events, of, until, terminal, input,
    words: () => of('words').filter(({ full }) => full !== undefined).map(({ who, full }) => `${who === 'person' ? '> ' : ''}${full}`),
    async say(text: string) {
      const id = newId();
      await agent.send({ id, text, files: [] });
      return id;
    },
    /** As a person does: the words, and then Enter. Two at once are taken for something pasted. */
    async type(text: string) {
      terminal.type(text);
      await until('what was typed', () => terminal.text().includes(text.replace(/\s/g, '')));
      await pause(200);
      terminal.type('\r');
    },
    /** Agrees over there. It takes no key at once, so that nobody does it by accident. */
    async agrees(key: string) {
      const count = of('ask-over').length;
      for (const end = Date.now() + 8_000; of('ask-over').length === count && Date.now() < end; await pause(100)) terminal.type(key);
      assert.equal(of('ask-over').length, count + 1);
    },
    turns: (count: number) => until(`${count} turns`, () => of('turn-over').length >= count),
  };
  return it;
}

test('what is typed in the terminal is a turn of the chat, and what is sent in the chat stands in the terminal', { skip }, async (t) => {
  const it = await open(t);
  await it.type('typed');
  await it.turns(1);
  assert.deepEqual(it.words(), ['> typed', 'heard over there']);
  assert.equal(it.of('turn-began')[0]!.woken, undefined);
  const id = await it.say('sent');
  await it.turns(2);
  assert.deepEqual(it.words().slice(2), ['> sent', 'heard over here']);
  assert.equal(it.of('words').find(({ full }) => full === 'sent')!.itemId, id);
  await it.until('it stands there', () => it.terminal.text().includes('›sent') && it.terminal.text().split('Workedfor').length > 2);
  assert.deepEqual(it.of('turn-over').map(({ how }) => how), ['done', 'done']);
  assert.deepEqual(faultsOf(it.events), []);
});

test('a request is answered on either side, and goes on the other', { skip }, async (t) => {
  const it = await open(t);
  await it.say('write');
  await it.until('the question', () => it.of('ask').length === 1);
  await it.until('the same over there', () => it.terminal.text().includes('Wouldyouliketorun'));
  await it.agrees('y');
  await it.turns(1);
  assert.deepEqual(it.of('ask-over').map(({ answer }) => answer), [null]);
  assert.ok(existsSync(path.join(it.input.folder, 'asked.txt')));

  it.terminal.forget();
  await it.type('write');
  await it.until('the second question', () => it.of('ask').length === 2);
  await it.agent.answer(it.of('ask')[1]!.askId, { kind: 'choice', choiceId: 'accept' });
  await it.turns(2);
  assert.deepEqual(it.of('turn-over').map(({ how }) => how), ['done', 'done']);
  await it.until('the end over there', () => it.terminal.text().includes('Workedfor'));
});

test('the chat stops and steers a turn that was begun in the terminal', { skip }, async (t) => {
  const it = await open(t);
  await it.type('long');
  await it.until('its command', () => it.of('act').length > 0);
  await it.agent.steer!({ id: 'steered', text: 'more', files: [] });
  await it.agent.stop();
  await it.turns(1);
  assert.equal(it.of('turn-over')[0]!.how, 'stopped');
  await it.say('sent');
  await it.turns(2);
  assert.equal(it.words().at(-1), 'heard over here');
});

test('model, effort and permission hold on both sides, whoever chose them', { skip }, async (t) => {
  // As in every chat: our own data is closed to it, for which Codex has the sandboxes under names of ours.
  const it = await open(t, { closed: [{ folder: '/var/tmp/cindertrack-closed', open: [], secrets: [] }] });
  await it.agent.change!({ permission: 'edits' });
  await it.type('typed');
  await it.turns(1);
  assert.deepEqual(it.of('options'), [], 'what the chat chose is no news to it');
  // While it works it takes no other mode.
  await it.until('the end over there', () => it.terminal.text().includes('Workedfor'));
  it.terminal.type('\x1b[Z');
  await it.until('plan mode', () => it.of('options').length > 0);
  assert.equal(it.of('options')[0]!.permission, 'plan');
  // The plan is asked about on both sides. Here it is agreed to.
  await it.type('plan');
  await it.until('the plan', () => it.of('ask').length === 1);
  await it.agent.answer(it.of('ask')[0]!.askId, { kind: 'plan', agreed: true });
  await it.turns(3);
  assert.equal(it.words().at(-1), 'planned and done');
  assert.equal(it.words().includes('> Implement the plan.'), false, 'the answer to the plan says it');
  assert.deepEqual(it.of('options').at(-1), { type: 'options', permission: 'edits' });
});

test('an effort chosen in the terminal is told, also where the chat has chosen none', { skip }, async (t) => {
  const it = await open(t);
  await it.type('/model');
  await it.until('the models', () => it.terminal.text().includes('SelectModelandEffort'));
  it.terminal.type('\r');
  await it.until('the efforts', () => it.terminal.text().includes('SelectReasoningLevel'));
  it.terminal.type('\x1b[B');
  it.terminal.type('\r');
  await it.until('it is told', () => it.of('options').length > 0);
  assert.deepEqual(it.of('options'), [{ type: 'options', effort: 'high' }]);
  await it.say('typed');
  await it.turns(1);
  assert.equal(it.of('options').length, 1);
});

test('a plan that is agreed to in the terminal is no longer asked about in the chat', { skip }, async (t) => {
  const it = await open(t, { options: { ...options, permission: 'plan' } });
  await it.say('plan');
  await it.until('the plan', () => it.of('ask').length === 1);
  await it.until('the same over there', () => it.terminal.text().includes('Implementthisplan?'));
  await it.agrees('\r');
  await it.turns(2);
  assert.deepEqual([it.of('ask-over').map(({ answer }) => answer), it.of('turn-over').map(({ how }) => how)], [[null], ['done', 'done']]);
  assert.equal(it.words().at(-1), 'planned and done');
  assert.notEqual(it.of('options').at(-1)!.permission, 'plan');
  assert.deepEqual(faultsOf(it.events), []);
});

test('another conversation in the terminal does not come into the chat, and that is said once', { skip }, async (t) => {
  const it = await open(t);
  await it.type('/new');
  await it.until('it is said', () => it.of('said').some(({ text }) => text.includes('another conversation')));
  it.terminal.forget();
  await it.type('typed');
  // An answer is drawn piece by piece, and this line at once.
  await it.until('its answer there', () => it.terminal.text().includes('Workedfor'));
  await it.say('sent');
  await it.turns(1);
  assert.deepEqual(it.words(), ['> sent', 'heard over here']);
  assert.equal(it.of('said').length, 1);
});

test('when the chat closes nothing of it is left, and its program goes first', { skip }, async (t) => {
  const it = await open(t);
  const below = processesBelow(process.pid).length;
  assert.ok(below > 0);
  await it.say('long');
  await it.until('its command', () => it.of('act').length > 0);
  await it.agent.close();
  assert.equal(it.of('turn-over').at(-1)!.how, 'stopped');
  assert.equal(it.terminal.pid, undefined);
  // The last of them may still be going.
  await it.until('nothing is left', () => processesBelow(process.pid).length === 0);
  assert.deepEqual(existsSync(it.input.scratch!) ? readdirSync(it.input.scratch!) : [], []);
});
