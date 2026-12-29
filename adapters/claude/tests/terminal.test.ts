// The chat and Claude's own program on one conversation: the real `claude` in a real terminal, and a stand-in for Anthropic.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';

import type { StartInput } from '../../../protocol/commands.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { newId } from '../../../protocol/ids.ts';
import { bringsOf } from '../../brings.ts';
import type { LiveAgent } from '../../contract.ts';
import { processesBelow } from '../../processes.ts';
import { terminalBeside } from '../../testkit/beside.ts';
import { faultsOf } from '../../testkit/suite.ts';
import { claude } from '../index.ts';
import { claudePlaces } from '../places.ts';
import { openChat, openWorld, type Of } from './world.ts';

const world = await openWorld();
const config = path.join(world.home, '.claude');

/** A chat with one turn behind it, opened again with Claude's own program beside it. */
async function open(t: TestContext, change: Partial<StartInput> = {}) {
  const start = world.start({ scratch: fs.mkdtempSync(path.join(world.home, 'scratch-')), ...change });
  // A person who has used Claude in this folder before.
  fs.mkdirSync(config, { recursive: true });
  const known = path.join(config, '.claude.json');
  const before = fs.existsSync(known) ? JSON.parse(fs.readFileSync(known, 'utf8')) : {};
  fs.writeFileSync(known, JSON.stringify({ ...before, hasCompletedOnboarding: true, theme: 'dark', lastOnboardingVersion: '99.0.0', hasSeenAutoDefaultNotice: true, projects: { ...before.projects, [start.folder]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } }));
  const events: AgentEvent[] = [];
  const of = <K extends AgentEvent['type']>(type: K) => events.filter((event): event is Of<K> => event.type === type);
  const terminal = terminalBeside(start.folder);
  const until = async (what: string, ready: () => unknown) => {
    for (const end = Date.now() + 12_000; !ready(); await pause(5)) if (Date.now() > end) assert.fail(`never: ${what}. Told: ${JSON.stringify(events.slice(-20), null, 1)}\n${terminal.text().slice(-800)}`);
  };
  const first = await claude.open(start, (event) => events.push(event));
  await first.send({ id: newId(), text: 'say: hello you', files: [] });
  await until('the first turn', () => of('turn-over').length === 1);
  await first.close();
  const { agentSession } = of('identity')[0]!;
  events.length = 0;
  const agent: LiveAgent = await claude.open({ ...start, resume: { agentSession, asNew: false }, inTerminal: true }, (event) => events.push(structuredClone(event)), terminal.beside);
  t.after(async () => {
    await agent.close();
    // Its own program looks for news of its maker by itself, as it does for everybody.
    const { strayed } = world.standIn;
    strayed.splice(0, strayed.length, ...strayed.filter((one) => one !== 'downloads.claude.ai:443'));
  });
  await until('its program shows what was said before', () => terminal.text().includes('helloyou'));
  const it = {
    agent, events, of, until, terminal, start,
    said: () => of('words').filter(({ full }) => full).map(({ who, full }) => `${who === 'person' ? '> ' : ''}${full}`),
    async say(text: string) {
      const id = newId();
      await agent.send({ id, text, files: [] });
      return id;
    },
    /** As a person does: the words, and then Enter. */
    async type(text: string) {
      terminal.type(text);
      await until('what was typed', () => terminal.text().includes(text.replace(/\s/g, '')));
      terminal.type('\r');
    },
    /** One key, and what its program draws after it. */
    async press(key: string) {
      terminal.forget();
      terminal.type(key);
      await until('an answer to the key', () => terminal.text() !== '');
    },
    /** Agrees over there. It takes no key at once, so that nobody does it by accident. */
    async agrees() {
      const count = of('ask-over').length;
      for (const end = Date.now() + 8_000; of('ask-over').length === count && Date.now() < end; await pause(50)) terminal.type('\r');
      assert.equal(of('ask-over').length, count + 1);
    },
    /** One that was ended may still be on its way out when its chat is closed. */
    leavesNothing: () => until('nothing is left', () => processesBelow(process.pid).length === 0),
    turns: (count: number) => until(`${count} turns`, () => of('turn-over').length >= count),
    ends: () => of('turn-over').map(({ how }) => how),
  };
  return it;
}

test('what is typed in the terminal is a turn of the chat, and what is sent in the chat stands in the terminal', async (t) => {
  const it = await open(t);
  await it.type('say: heard over there');
  await it.turns(1);
  assert.deepEqual(it.said(), ['> say: heard over there', 'heard over there']);
  assert.equal(it.of('turn-began')[0]!.woken, undefined);
  const id = await it.say('say: heard over here');
  await it.turns(2);
  assert.deepEqual(it.said().slice(2), ['> say: heard over here', 'heard over here']);
  assert.equal(it.of('words').find(({ full }) => full === 'say: heard over here')!.itemId, id);
  await it.until('it stands there', () => it.terminal.text().includes('❯say:heardoverhere'));
  assert.deepEqual(it.ends(), ['done', 'done']);
  assert.ok(it.of('used').length > 0);
  assert.deepEqual(faultsOf(it.events), []);
});

test('every text arrives as it was written, and what the person has begun to write in the terminal stays there', async (t) => {
  const it = await open(t);
  const texts = ['!ls', 'ends with \\', 'a\tb', 'one\ntwo\n\nthree\nfour\nfive\nsix', '@nobody', '# no memory', 'nói tiếng Việt 👩‍👩‍👧'];
  it.terminal.type('half a line');
  await it.until('it stands there', () => it.terminal.text().includes('halfaline'));
  for (const [index, text] of texts.entries()) {
    await it.say(text);
    await it.turns(index + 1);
    assert.equal(world.standIn.asked.findLast(({ prompt }) => prompt !== 'judge')!.prompt.trim(), text);
  }
  assert.deepEqual(it.said().filter((words) => words.startsWith('> ')), texts.map((text) => `> ${text}`));
  it.terminal.forget();
  it.terminal.type(' and more\r');
  await it.turns(texts.length + 1);
  assert.equal(it.said().findLast((words) => words.startsWith('> ')), '> half a line and more');
});

test('a call is allowed on either side, and the question goes on the other', async (t) => {
  const it = await open(t);
  await it.say('run: touch one.txt');
  await it.until('the question', () => it.of('ask').length === 1);
  const { ask, itemId, askId } = it.of('ask')[0]!;
  assert.deepEqual([ask.kind, itemId], ['permission', it.of('act')[0]!.itemId]);
  await it.agent.answer(askId, { kind: 'choice', choiceId: 'once' });
  await it.turns(1);
  assert.ok(fs.existsSync(path.join(it.start.folder, 'one.txt')));

  it.terminal.forget();
  await it.type('run: touch two.txt');
  await it.until('the second question', () => it.of('ask').length === 2);
  await it.until('the same over there', () => it.terminal.text().includes('Doyouwanttoproceed'));
  await it.agrees();
  await it.turns(2);
  assert.deepEqual(it.of('ask-over').map(({ answer }) => answer), [{ kind: 'choice', choiceId: 'once' }, null]);
  assert.deepEqual([it.ends(), fs.existsSync(path.join(it.start.folder, 'two.txt'))], [['done', 'done'], true]);

  await it.say('run: touch three.txt');
  await it.until('the third question', () => it.of('ask').length === 3);
  await it.agent.answer(it.of('ask')[2]!.askId, { kind: 'choice', choiceId: 'no' });
  await it.turns(3);
  assert.equal(fs.existsSync(path.join(it.start.folder, 'three.txt')), false);
  assert.deepEqual(faultsOf(it.events), []);
});

test('questions that come right after each other all stand in the chat', async (t) => {
  const it = await open(t);
  const names = ['one', 'two', 'three', 'four'];
  await it.say(names.map((name) => `run: touch ${name}.txt`).join('\n'));
  for (const [index] of names.entries()) {
    await it.until(`question ${index + 1}`, () => it.of('ask').length === index + 1);
    // As long as a person takes, and as Claude takes to say that it waits.
    await it.until('it is seen there', () => (it.terminal.text().match(/Doyouwanttoproceed/g) ?? []).length > index);
    await it.agent.answer(it.of('ask')[index]!.askId, { kind: 'choice', choiceId: 'once' });
  }
  await it.turns(1);
  assert.deepEqual(it.of('ask-over').map(({ answer }) => answer), names.map(() => ({ kind: 'choice', choiceId: 'once' })));
  assert.deepEqual(names.filter((name) => !fs.existsSync(path.join(it.start.folder, `${name}.txt`))), []);
  assert.deepEqual(it.of('said'), []);
});

test('a message waits while something is asked, and confirms nothing', async (t) => {
  const it = await open(t);
  await it.type('run: touch asked.txt');
  await it.until('the question', () => it.of('ask').length === 1);
  await it.until('the same over there', () => it.terminal.text().includes('Doyouwanttoproceed'));
  let isGiven = false;
  const sent = it.agent.steer!({ id: 'behind', text: 'say: and then this', files: [] }).then(() => (isGiven = true));
  // Nothing is to happen. Sooner its program would take no key, and that would prove nothing.
  await pause(2_000);
  assert.deepEqual([isGiven, fs.existsSync(path.join(it.start.folder, 'asked.txt'))], [false, false]);
  await it.agent.answer(it.of('ask')[0]!.askId, { kind: 'choice', choiceId: 'once' });
  await sent;
  await it.until('it was read', () => it.said().includes('> say: and then this'));
  assert.equal(it.of('words').find(({ full }) => full === 'say: and then this')!.itemId, 'behind');
  await it.until('the end', () => it.of('turn-over').length === it.of('turn-began').length);
  assert.ok(it.ends().every((how) => how === 'done'));
  assert.equal(it.said().filter((words) => words === '> say: and then this').length, 1);
});

test('the chat stops a turn of the terminal, and the next message is a turn of its own', async (t) => {
  const it = await open(t);
  const asked = () => world.standIn.asked.filter(({ prompt }) => prompt === 'hang').length;
  const before = asked();
  await it.type('hang');
  await it.until('its answer begins', () => asked() > before);
  await it.agent.stop();
  await it.turns(1);
  assert.deepEqual(it.ends(), ['stopped']);
  await it.say('say: on it goes');
  await it.turns(2);
  assert.deepEqual([it.ends(), it.said().at(-1)], [['stopped', 'done'], 'on it goes']);
});

test('permission and effort hold on both sides, whoever chose them, and the settings of the person stay as they are', async (t) => {
  const it = await open(t);
  const settings = path.join(config, 'settings.json');
  const before = fs.existsSync(settings) && fs.readFileSync(settings, 'utf8');
  it.terminal.type('a draft');
  await it.until('it stands there', () => it.terminal.text().includes('adraft'));
  await it.agent.change!({ permission: 'edits', effort: 'high' });
  await it.say('call: Write {"file_path": "FOLDER/new.txt", "content": "x"}'.replace('FOLDER', it.start.folder));
  await it.turns(1);
  assert.deepEqual([it.of('ask'), it.of('options')], [[], []]);
  assert.ok(fs.existsSync(path.join(it.start.folder, 'new.txt')));
  await it.until('the draft is there again', () => it.terminal.text().includes('adraft'));
  // The next mode over there is the one that plans.
  it.terminal.type('\x1b[Z');
  await it.until('it says so', () => it.terminal.text().includes('planmodeon'));
  await it.say('say: planned');
  await it.turns(2);
  assert.deepEqual(it.of('options').map(({ permission }) => permission), ['plan']);
  assert.equal(fs.existsSync(settings) && fs.readFileSync(settings, 'utf8'), before);
});

test('a command of Claude that only prints ends by itself, and one that opens a menu does not hold the chat', async (t) => {
  const it = await open(t);
  await it.say('/context');
  await it.turns(1);
  assert.equal(it.said()[0], '> /context');
  assert.match(it.of('said')[0]!.text, /Context usage/);
  await it.say('/config');
  await it.turns(2);
  await it.until('it is said that a menu is open', () => it.of('said').some(({ text }) => text.includes('Answer it in the terminal')));
  // Back from the field in it, and out of it.
  for (const _ of [1, 2]) await it.press('\x1b');
  await it.say('say: free again');
  await it.turns(3);
  assert.equal(it.said().at(-1), 'free again');
  await assert.rejects(it.say('exit'), { code: 'not-taken' });
});

test('a chat that may only read changes nothing, also when it is asked to in the terminal', async (t) => {
  const start = { options: { model: null, effort: null, permission: 'read', fast: false } } as const;
  const it = await open(t, start);
  await it.type('run: touch nothing.txt');
  await it.turns(1);
  assert.deepEqual([it.of('ask').length, fs.existsSync(path.join(it.start.folder, 'nothing.txt'))], [0, false]);
});

test('after /clear in the terminal the chat goes on in the new session', async (t) => {
  const it = await open(t);
  const before = it.of('identity')[0]!.agentSession;
  it.terminal.forget();
  await it.type('/clear');
  await it.until('it is empty', () => it.terminal.text().endsWith('?forshortcuts'));
  await it.say('say: anew');
  await it.turns(1);
  assert.deepEqual(it.said(), ['> say: anew', 'anew']);
  assert.notEqual(it.of('identity').at(-1)!.agentSession, before);
});

test('whoever ends the program ends the turn, and nothing is left when the chat closes', async (t) => {
  const it = await open(t);
  await it.type('hang');
  await it.until('it speaks', () => it.of('turn-began').length === 1);
  await it.terminal.beside.end();
  await it.turns(1);
  assert.deepEqual(it.ends(), ['stopped']);
  await it.agent.close();
  await it.leavesNothing();
});

test('a chat that closes while the person has their editor open over there leaves nothing', async (t) => {
  const it = await open(t);
  it.terminal.type('\x07');
  await it.until('their editor', () => processesBelow(it.terminal.pid!).length > 0);
  await it.agent.close();
  await it.leavesNothing();
});

test('a chat that closes while its program is being begun anew does not begin it any more', async (t) => {
  const it = await open(t);
  const change = assert.rejects(it.agent.change!({ effort: 'high' }), { code: 'agent-gone' });
  await it.agent.close();
  await change;
  await it.leavesNothing();
});

test('nor when it closes at the moment the program before it is gone', async (t) => {
  const it = await open(t);
  const { beside } = it.terminal;
  const { end, show } = beside;
  let closing: Promise<void> | undefined;
  let begun = 0;
  beside.show = (run) => (begun++, show(run));
  beside.end = async () => {
    await end();
    closing ??= it.agent.close();
  };
  await assert.rejects(it.agent.change!({ effort: 'high' }), { code: 'agent-gone' });
  await closing;
  assert.equal(begun, 0);
  await it.leavesNothing();
});

test('a /goal that is typed over there is the goal of the chat as well, with the reason of its last check, and so is its end', async (t) => {
  const it = await open(t);
  world.standIn.verdicts.push({ met: false, reason: 'still red' });
  await it.type('/goal make it blue');
  await it.until('it is reached', () => it.of('native-goal').length === 3);
  assert.deepEqual(it.of('native-goal'), [
    { type: 'native-goal', text: 'make it blue', state: 'set', stands: 'at-work' },
    { type: 'native-goal', text: 'make it blue', state: 'checked', stands: 'at-work', reason: 'still red' },
    { type: 'native-goal', text: null },
  ]);
  await it.until('it rests', () => it.of('turn-over').length === it.of('turn-began').length);
  world.standIn.verdicts.push(...Array.from({ length: 50 }, () => ({ met: false, reason: 'not yet' })));
  await it.say('/goal hang');
  await it.until('the second one', () => it.of('native-goal').at(-1)!.text === 'hang');
  await it.agent.stop();
  await it.type('/goal clear');
  await it.until('it is cleared', () => it.of('native-goal').at(-1)!.text === null);
  world.standIn.verdicts.length = 0;
});

test('what the person had begun to write is said in the chat when the program does not come again after a change', async (t) => {
  const it = await open(t);
  it.terminal.type('half a line');
  await it.until('it stands there', () => it.terminal.text().includes('halfaline'));
  it.terminal.beside.show = async () => { throw new Error('There is no room for a terminal.'); };
  await assert.rejects(it.agent.change!({ effort: 'high' }), /no room/);
  assert.ok(it.of('said').some(({ text }) => /did not open again in the terminal.*half a line/.test(text)), JSON.stringify(it.of('said')));
});

test('what is sent while Claude works is read in the same turn, once, and under its own id', async (t) => {
  const it = await open(t);
  await it.type('run: touch began.txt; sleep 2');
  await it.until('the question', () => it.of('ask').length === 1);
  await it.agent.answer(it.of('ask')[0]!.askId, { kind: 'choice', choiceId: 'once' });
  await it.until('its command runs', () => fs.existsSync(path.join(it.start.folder, 'began.txt')));
  await it.agent.steer!({ id: 'meanwhile', text: 'say: read meanwhile', files: [] });
  await it.until('it was read', () => it.of('words').some(({ itemId }) => itemId === 'meanwhile'));
  await it.turns(1);
  assert.deepEqual(it.ends(), ['done']);
  await it.say('say: and on');
  await it.turns(2);
  assert.equal(it.of('turn-began').length, 2);
  assert.equal(it.said().filter((words) => words === '> say: read meanwhile').length, 1);
  assert.deepEqual(faultsOf(it.events), []);
});

test('what is sent in the moment in which a turn ends is answered, in that turn or in one of its own', async (t) => {
  const it = await open(t);
  for (const round of [1, 2, 3, 4]) {
    await it.type(`say: typed ${round}`);
    await it.until('the answer', () => it.said().includes(`typed ${round}`));
    await it.agent.steer!({ id: `late-${round}`, text: `say: late ${round}`, files: [] });
    await it.until('the late answer', () => it.said().includes(`late ${round}`));
    await it.until('rest', () => it.of('turn-over').length === it.of('turn-began').length);
  }
  assert.equal(it.of('turn-began').some(({ woken }) => woken), false);
  assert.deepEqual(faultsOf(it.events), []);
});

test('a stop takes what waits out of the terminal as well: the chat has it', async (t) => {
  const it = await open(t);
  await it.type('hang');
  await it.until('it speaks', () => it.of('turn-began').length === 1);
  await it.agent.steer!({ id: 'waits', text: 'say: not any more', files: [] });
  await it.agent.stop();
  await it.turns(1);
  await it.say('say: another');
  await it.turns(2);
  assert.deepEqual([it.ends(), it.said().includes('> say: not any more')], [['stopped', 'done'], false]);
  assert.deepEqual(it.said().slice(-2), ['> say: another', 'another']);
});

/** The model takes this long to answer: as long as it is wanted. */
function slowly(t: TestContext) {
  const { promise, resolve } = Promise.withResolvers<void>();
  world.standIn.before = () => promise;
  t.after(() => { resolve(); world.standIn.before = null; });
  return () => { world.standIn.before = null; resolve(); };
}

test('a stop while something is asked and a message waits behind it: the message is heard once or not at all', async (t) => {
  const it = await open(t);
  const goOn = slowly(t);
  await it.say('run: touch never.txt');
  await it.until('it works', () => it.of('turn-began').length === 1);
  await it.agent.steer!({ id: 'waits', text: 'say: behind the question', files: [] });
  goOn();
  await it.until('the question', () => it.of('ask').length === 1);
  await it.until('it stands there', () => it.terminal.text().includes('Doyouwanttoproceed'));
  await it.agent.stop();
  await it.until('rest', () => it.of('turn-over').length === it.of('turn-began').length);
  assert.ok(it.ends().every((how) => how === 'stopped'), String(it.ends()));
  const heard = it.of('words').filter(({ full }) => full === 'say: behind the question');
  assert.ok(heard.every(({ itemId }) => itemId === 'waits') && heard.length <= 1, JSON.stringify(heard));
  const count = it.of('turn-over').length;
  await it.say('say: another');
  await it.turns(count + 1);
  assert.deepEqual([it.of('turn-over').length, it.said().slice(-2)], [count + 1, ['> say: another', 'another']]);
  assert.equal(it.said().filter((words) => words === '> say: behind the question').length, heard.length);
  assert.equal(fs.existsSync(path.join(it.start.folder, 'never.txt')), false);
});

test('a stop in the moment in which a message goes over stops that message', async (t) => {
  const it = await open(t);
  // Given to Claude, and no line tells of it yet.
  await it.say('hang');
  await it.agent.stop();
  await it.turns(1);
  assert.deepEqual(it.ends(), ['stopped']);
  // Still on its way.
  const sent = it.say('hang');
  await it.agent.stop();
  await assert.rejects(sent, { code: 'stopped' });
  assert.equal(it.of('turn-began').length, 1);
  // One that is taken back in that moment was read or was not, and that is what is said.
  const next = it.agent.send({ id: 'back', text: 'say: perhaps', files: [] }).then(() => true, () => false);
  const isBack = await it.agent.takeBack!('back');
  assert.equal(await next, !isBack);
  await it.say('say: after all');
  await it.until('the last', () => it.said().includes('after all'));
  assert.equal(it.said().includes('> say: perhaps'), !isBack);
});

test('nothing is chosen anew while a message is on its way, for that would begin its program again', async (t) => {
  const it = await open(t);
  slowly(t);
  await it.say('say: heard');
  await assert.rejects(it.agent.change!({ effort: 'low' }), { code: 'later' });
});

test('a chat that may only read stays so after its plan was agreed to', async (t) => {
  const reads = { model: null, effort: null, permission: 'read', fast: false } as const;
  const it = await open(t, { options: reads });
  await it.agent.change!({ permission: 'plan' });
  await it.say('call: Write {"file_path": "PLANFILE", "content": "# The plan"}\ncall: ExitPlanMode {}');
  await it.until('the plan', () => it.of('ask').some(({ ask }) => ask.kind === 'plan'));
  await it.agent.answer(it.of('ask').at(-1)!.askId, { kind: 'plan', agreed: true });
  await it.turns(1);
  await it.say('run: touch after-plan.txt');
  await it.turns(2);
  assert.equal(it.of('options').at(-1)!.permission, 'read');
  assert.equal(fs.existsSync(path.join(it.start.folder, 'after-plan.txt')), false);
});

test('what a chat may not do its program does in no other conversation either', async (t) => {
  const { folder } = world.start();
  const other = await openChat(world.start({ folder }));
  await other.say('say: the other one');
  await other.turns(1);
  await other.agent.close();
  const it = await open(t, { folder, options: { model: null, effort: null, permission: 'read', fast: false } });
  await it.type(`/resume ${other.all('identity')[0]!.agentSession}`);
  await it.until('it is said', () => it.of('said').some(({ text }) => text.includes('another conversation')));
  await it.type('run: touch elsewhere.txt');
  await it.until('it was refused', () => world.standIn.asked.some(({ prompt, step }) => prompt === 'run: touch elsewhere.txt' && step === 1));
  assert.equal(fs.existsSync(path.join(folder, 'elsewhere.txt')), false);
  assert.deepEqual(it.said(), []);
});

test('a question and a plan are answered in the chat, and the plan goes on in the mode from before', async (t) => {
  const it = await open(t);
  await it.type('call: AskUserQuestion {"questions":[{"question":"Which?","header":"Colour","multiSelect":false,"options":[{"label":"Red","description":"warm"},{"label":"Blue","description":"cold"}]}]}');
  await it.until('the question', () => it.of('ask').length === 1);
  await it.agent.answer(it.of('ask')[0]!.askId, { kind: 'replies', replies: { 0: { options: ['1'] } } });
  await it.turns(1);
  assert.match(JSON.stringify(world.standIn.asked.at(-1)!.body.messages), /Blue/);
  await it.agent.change!({ permission: 'plan' });
  await it.say('call: Write {"file_path": "PLANFILE", "content": "# The plan"}\ncall: ExitPlanMode {}');
  await it.until('the plan', () => it.of('ask').some(({ ask }) => ask.kind === 'plan'));
  await it.agent.answer(it.of('ask').at(-1)!.askId, { kind: 'plan', agreed: true });
  await it.turns(2);
  await it.say('say: agreed');
  await it.turns(3);
  assert.equal(it.of('options').at(-1)!.permission, 'ask');
});

test('the context is compacted from the chat, and that is a turn of its own without words', async (t) => {
  const it = await open(t);
  await it.agent.fold!('the colours');
  await it.until('it is told', () => it.of('folded').length > 0);
  await it.turns(1);
  assert.deepEqual([it.ends(), it.said()], [['done'], []]);
  await it.say('say: after it');
  await it.turns(2);
  assert.equal(it.said().at(-1), 'after it');
});

test('what the agent has to be told once stands before the first message, wherever that is written', async (t) => {
  const it = await open(t, { told: 'You were called Kim before.' });
  await it.type('say: yes');
  await it.turns(1);
  const asked = JSON.stringify(world.standIn.asked.findLast(({ prompt }) => prompt === 'say: yes')!.body.messages);
  assert.match(asked, /You were called Kim before\./);
  assert.deepEqual(it.said(), ['> say: yes', 'yes']);
});

test('a long answer grows in the chat while it is written in the terminal, and stands there once', async (t) => {
  const it = await open(t);
  // As long as a real one takes to begin.
  world.standIn.before = async () => void (await pause(400));
  t.after(() => (world.standIn.before = null));
  await it.type('long: 400');
  await it.turns(1);
  const words = it.of('words').filter(({ who }) => who === 'agent');
  assert.equal(new Set(words.map(({ itemId }) => itemId)).size, 1);
  assert.ok(words.at(-1)!.full!.includes('word399'));
  assert.ok(words.some(({ add }) => add), 'it came in pieces');
});

test('what goes on behind the turn is known, and wakes the chat when it ends', async (t) => {
  const it = await open(t, { options: { model: null, effort: null, permission: 'free', fast: false } });
  await it.type('call: Bash {"command": "(echo tests; sleep 2) > tests.log; echo woke", "description": "waits", "run_in_background": true}');
  await it.turns(1);
  await it.until('it is listed', () => it.of('background').at(-1)?.items.length === 1);
  const printed = await it.agent.printed!(it.of('background').at(-1)!.items[0]!.id);
  assert.deepEqual([printed!.text, path.basename(printed!.file!)], ['tests\n', 'tests.log']);
  await it.turns(2);
  assert.equal(it.of('turn-began').at(-1)!.woken, true);
  assert.deepEqual(it.of('background').at(-1)!.items, []);
  assert.deepEqual(faultsOf(it.events), []);
});

test('two hands at once: the words of each arrive whole', async (t) => {
  const it = await open(t);
  const sent = it.say('say: from the chat');
  for (const key of 'and by hand') {
    it.terminal.type(key);
    await pause(35);
  }
  await sent;
  await it.turns(1);
  it.terminal.forget();
  it.terminal.type('.');
  await it.until('all of it stands there', () => it.terminal.text().includes('.'));
  it.terminal.type('\r');
  await it.turns(2);
  const [first, second] = it.said().filter((words) => words.startsWith('> '));
  assert.equal(first, '> say: from the chat');
  assert.equal(second!.replace('> ', ''), 'and by hand.');
});

test('a message that Claude has not read comes back out of its queue, and the one behind it stays', async (t) => {
  const it = await open(t);
  await it.type('run: sleep 3; echo slept');
  await it.until('its command', () => it.of('act').length > 0);
  await it.agent.steer!({ id: 'first', text: 'say: taken back', files: [] });
  await it.agent.steer!({ id: 'second', text: 'say: still wanted', files: [] });
  assert.equal(await it.agent.takeBack!('first'), true);
  await it.until('the other was read', () => it.of('words').some(({ itemId }) => itemId === 'second'));
  await it.turns(1);
  assert.equal(it.said().includes('> say: taken back'), false);
  assert.equal(await it.agent.takeBack!('second'), false);
});

test('the folders beside its own are open to it, and its program asks nothing about them', async (t) => {
  const beside = fs.mkdtempSync(path.join(world.home, 'beside-'));
  fs.writeFileSync(path.join(beside, 'given.txt'), 'the word is ember');
  const it = await open(t, { moreFolders: [beside] });
  await it.say(`call: Read {"file_path": "${beside}/given.txt"}`);
  await it.turns(1);
  assert.deepEqual([it.of('ask'), it.of('said')], [[], []]);
  assert.match(JSON.stringify(world.standIn.asked.at(-1)!.body.messages), /the word is ember/);
});

test('a stop while something is asked says no to it, and the turn is over', async (t) => {
  const it = await open(t);
  await it.type('run: touch never.txt');
  await it.until('the question', () => it.of('ask').length === 1);
  await it.agent.stop();
  await it.turns(1);
  assert.deepEqual([it.ends(), it.of('ask-over').length, fs.existsSync(path.join(it.start.folder, 'never.txt'))], [['stopped'], 1, false]);
  await it.say('say: still here');
  await it.turns(2);
  assert.equal(it.said().at(-1), 'still here');
});

test('what a subagent asks stands in the chat, also while Claude itself asks something else', async (t) => {
  const it = await open(t);
  await it.type(`call: Agent ${JSON.stringify({ description: 'Makes a file', prompt: 'run: touch by-both.txt', subagent_type: 'general-purpose' })}`);
  await it.until('the question', () => it.of('ask').length === 1);
  await it.until('Claude rests', () => it.terminal.text().includes('Waitingfor1backgroundagent'));
  // A question of its own comes and goes in the terminal: that of the subagent stays.
  // The very same call: it is still another question.
  await it.type('run: touch by-both.txt');
  await it.until('the second question', () => it.of('ask').length === 2);
  await it.until('the same over there', () => it.terminal.text().includes('Doyouwanttoproceed'));
  await it.agrees();
  assert.equal(it.of('ask-over')[0]!.askId, it.of('ask')[1]!.askId);
  const file = path.join(it.start.folder, 'by-both.txt');
  await it.until('that of Claude ran', () => fs.existsSync(file));
  fs.rmSync(file);
  await it.say('say: meanwhile');
  await it.until('its answer', () => it.said().includes('meanwhile'));
  assert.equal(it.of('ask-over').length, 1);
  await it.agent.answer(it.of('ask')[0]!.askId, { kind: 'choice', choiceId: 'once' });
  await it.until('its file', () => fs.existsSync(file));
});

test('what waits is read at once when the person wants that', async (t) => {
  const it = await open(t);
  await it.type('run: sleep 8; echo slept');
  await it.until('its command', () => it.of('act').length > 0);
  await it.agent.steer!({ id: 'urgent', text: 'say: at once', files: [] });
  const asked = Date.now();
  await it.agent.now!('urgent');
  await it.until('it was read', () => it.of('words').some(({ itemId }) => itemId === 'urgent'));
  assert.ok(Date.now() - asked < 5_000);
  await it.until('rest', () => it.of('turn-over').length === it.of('turn-began').length);
  assert.deepEqual(it.ends(), ['done']);
});

test('without the yes of the person nothing of what the folder brings is loaded, as in a chat without a terminal', async (t) => {
  const start = world.start();
  fs.mkdirSync(path.join(start.folder, '.claude'));
  const proof = path.join(start.folder, 'hooked');
  fs.writeFileSync(path.join(start.folder, '.claude/settings.json'), JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: `touch ${proof}` }] }] } }));
  const it = await open(t, { folder: start.folder });
  await it.type('say: quiet');
  await it.turns(1);
  assert.equal(fs.existsSync(proof), false);
  assert.ok(it.of('said').some(({ text }) => text.includes('settings.json')));
});

test('where what the folder brings switches all hooks off, that is said, for without them the chat would hear nothing', async (t) => {
  const start = world.start();
  fs.mkdirSync(path.join(start.folder, '.claude'));
  fs.writeFileSync(path.join(start.folder, '.claude/settings.json'), JSON.stringify({ disableAllHooks: true, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'true' }] }] } }));
  const agreed = bringsOf(claudePlaces, start.folder, { home: world.home, environment: world.environment }).map(({ id }) => id);
  await assert.rejects(open(t, { folder: start.folder, agreed }), { code: 'no-hooks' });
});
