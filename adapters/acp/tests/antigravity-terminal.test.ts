// The chat and Antigravity's own program on one conversation: the real `agy` in a real terminal, where it is installed, and a stand-in for the Gemini API.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';

import type { Outgoing, StartInput } from '../../../protocol/commands.ts';
import { newId } from '../../../protocol/ids.ts';
import { signal } from '../../processes.ts';
import { terminalBeside } from '../../testkit/beside.ts';
import { faultsOf } from '../../testkit/suite.ts';
import { acpAdapter } from '../index.ts';
import { antigravity } from '../profiles/antigravity.ts';
import { environment, home, settings, skip, standIn } from './antigravity-world.ts';
import { Chat, newFolder } from './help.ts';

const adapter = acpAdapter(antigravity);
const startOf = (change: Partial<StartInput> = {}): StartInput => ({
  chatId: 'c1', adapter: 'antigravity', folder: realpathSync(newFolder()), environment, options: { model: null, effort: null, permission: 'ask', fast: false },
  resume: null, skills: [], helpers: true, tools: null, preface: null, moreFolders: [], scratch: mkdtempSync(path.join(home, 'scratch-')), ...change,
});
const programs = () => execFileSync('ps', ['-Awwo', 'pid=,command='], { encoding: 'utf8' }).split('\n').filter((line) => line.includes(home) && line.includes('--conversation')).length;

/** A chat with one turn behind it, opened again with Antigravity's own program beside it. */
async function open(t: TestContext, change: Partial<StartInput> = {}) {
  const start = startOf(change);
  const first = await Chat.open(adapter, { ...start, options: { ...start.options, permission: 'ask' } });
  await first.turn('say: hello you');
  const { agentSession } = first.of('identity')[0]!;
  assert.deepEqual(await first.end(), []);
  const terminal = terminalBeside(start.folder);
  const chat = await Chat.open({ open: (input, tell) => adapter.open(input, tell, terminal.beside) }, { ...start, resume: { agentSession, asNew: false }, inTerminal: true });
  t.after(() => chat.end());
  const until = async (what: string, ready: () => unknown) => {
    for (const end = Date.now() + 12_000; !ready(); await pause(5)) if (Date.now() > end) assert.fail(`never: ${what}. Told: ${JSON.stringify(chat.events.slice(-20), null, 1)}\n${terminal.text().slice(-800)}`);
  };
  await until('its program shows what was said before', () => terminal.text().includes('hello you'.replace(' ', '')) && terminal.text().includes('?forshortcuts'));
  const write = async (text: string) => {
    terminal.forget();
    terminal.type(text);
    // It draws other things in between, so the letters only have to come in their order.
    await until('what was typed', () => {
      let at = 0;
      const letters = [...text.replace(/\s/g, '')];
      for (const letter of terminal.text()) if (letter === letters[at]) at++;
      return at >= letters.length;
    });
  };
  const words = (who: 'person' | 'agent') => [...new Set(chat.of('words').filter((one) => one.who === who).map(({ itemId }) => itemId))].map((id) => chat.of('words').filter((one) => one.itemId === id).map(({ full, add }) => full ?? add ?? '').join(''));
  return {
    chat, terminal, start, agentSession, until, of: chat.of.bind(chat),
    said: () => words('person'),
    answered: () => words('agent'),
    async say(text: string, more: Partial<Outgoing> = {}) {
      const message = chat.message(text, more);
      await chat.agent.send(message);
      return message.id;
    },
    write,
    /** As a person does: the words, and then Enter. */
    async type(text: string) {
      await write(text);
      terminal.type('\r');
    },
    turns: (count: number) => until(`${count} turns`, () => chat.of('turn-over').length >= count),
    ends: () => chat.of('turn-over').map(({ how }) => how),
    /** The model was asked, and holds its answer back. */
    works: (words: string) => until(`it works on ${words}`, () => standIn.asked.at(-1)?.words === words),
    asks: (count: number) => until(`${count} questions`, () => chat.of('ask').length >= count),
  };
}
const yes = { kind: 'choice', choiceId: 'allow' } as const;
const no = { kind: 'choice', choiceId: 'deny' } as const;

test('what is typed in the terminal is a turn of the chat, and what is sent in the chat stands in the terminal', { skip }, async (t) => {
  const it = await open(t);
  await it.type('say: heard over there');
  await it.turns(1);
  assert.deepEqual([it.said(), it.answered()], [['say: heard over there'], ['heard over there']]);
  assert.equal(it.of('turn-began')[0]!.woken, undefined);
  it.terminal.forget();
  const id = await it.say('say: heard over here');
  await it.turns(2);
  assert.deepEqual([it.said()[1], it.answered()[1]], ['say: heard over here', 'heard over here']);
  assert.equal(it.of('words').find(({ full }) => full === 'say: heard over here')!.itemId, id);
  await it.until('it stands there', () => it.terminal.text().includes('>say:heardoverhere'));
  assert.deepEqual(it.ends(), ['done', 'done']);
  assert.deepEqual(it.of('used').map(({ input, cacheRead, output }) => [input, cacheRead, output]).filter(([, , output]) => output), [[20, 100, 8], [20, 100, 8]]);
  assert.deepEqual(faultsOf(it.chat.events), []);
});

test('every text arrives as it was written, and what the person has begun to write in the terminal stays there', { skip }, async (t) => {
  const it = await open(t);
  const texts = ['!ls', 'ends with \\', 'a\tb', 'one\ntwo\n\nthree', '@nobody', '/nothing of the kind', '# no memory', 'nói tiếng Việt 👩‍👩‍👧'];
  await it.write('say: half');
  for (const [index, text] of texts.entries()) {
    await it.say(text);
    await it.turns(index + 1);
    // Its box knows no tabs.
    assert.equal(standIn.asked.at(-1)!.words, text.replace('\t', '    '));
  }
  assert.deepEqual(it.said(), texts);
  it.terminal.type(' and more\r');
  await it.turns(texts.length + 1);
  assert.equal(it.said().at(-1), 'say: half and more');
});

test('a long answer stands in the chat whole and once, and what the model thinks beside it', { skip }, async (t) => {
  const it = await open(t);
  const long = `${'many words '.repeat(1_200)}and an end`;
  await it.say(`say: ${long}`);
  await it.turns(1);
  assert.deepEqual([it.said(), it.answered()], [[`say: ${long}`], [long]]);
  await it.say('think: after all');
  await it.turns(2);
  assert.deepEqual([it.of('thought').map(({ add }) => add), it.answered().at(-1)], [['Hm'], 'after all']);
});

test('a call is allowed or refused on either side, and the question goes on the other', { skip }, async (t) => {
  const it = await open(t);
  const made = (name: string) => existsSync(path.join(it.start.folder, name));
  it.terminal.forget();
  await it.say('run: touch one.txt');
  await it.asks(1);
  const { ask, itemId, askId } = it.of('ask')[0]!;
  assert.deepEqual([ask.kind, itemId], ['permission', it.of('act')[0]!.itemId]);
  await it.until('the same over there', () => it.terminal.text().includes('Runthiscommand?'));
  await it.chat.agent.answer(askId, yes);
  await it.turns(1);
  assert.ok(made('one.txt'));

  await it.type('run: touch two.txt');
  await it.asks(2);
  await it.until('the same over there', () => it.terminal.text().includes('Runthiscommand?'));
  it.terminal.type('\r');
  await it.turns(2);
  assert.ok(made('two.txt'));
  assert.deepEqual(it.of('ask-over').map(({ answer }) => answer), [yes, null]);

  await it.say(`write: ${path.join(it.start.folder, 'three.txt')}`);
  await it.asks(3);
  await it.chat.agent.answer(it.of('ask')[2]!.askId, { ...no, note: 'call it four' });
  // Its question has no room for words, so they are what it hears next.
  await it.turns(4);
  assert.deepEqual([made('three.txt'), it.of('act').at(-1)!.state, standIn.asked.at(-1)!.whole.includes('call it four')], [false, 'refused', true]);
  assert.deepEqual([it.ends(), it.said().length, faultsOf(it.chat.events)], [['done', 'done', 'done', 'done'], 3, []]);
});

test('of several calls at once each is asked about in the chat, and a yes to one is none to the other', { skip }, async (t) => {
  const it = await open(t);
  const made = (name: string) => existsSync(path.join(it.start.folder, name));
  await it.say('both: touch a.txt && touch b.txt');
  await it.asks(1);
  const command = () => { const { ask } = it.of('ask').at(-1)!; return ask.kind === 'permission' && ask.act.kind === 'run' ? ask.act.command : ''; };
  const first = command();
  await it.chat.agent.answer(it.of('ask')[0]!.askId, yes);
  await it.asks(2);
  assert.deepEqual([first, command()].sort(), ['touch a.txt', 'touch b.txt']);
  await it.chat.agent.answer(it.of('ask')[1]!.askId, no);
  await it.turns(1);
  assert.deepEqual([made(first.slice(6)), made(command().slice(6)), it.of('ask').length, faultsOf(it.chat.events)], [true, false, 2, []]);
});

test('what a subagent asks stands in the chat, also while the agent itself asks something else', { skip }, async (t) => {
  const it = await open(t);
  await it.say('help: run: touch sub.txt');
  await it.asks(1);
  await it.say('run: touch own.txt');
  await it.asks(2);
  for (const { askId } of it.of('ask')) await it.chat.agent.answer(askId, yes);
  await it.until('all is done', () => existsSync(path.join(it.start.folder, 'sub.txt')) && existsSync(path.join(it.start.folder, 'own.txt')) && it.of('turn-over').length === it.of('turn-began').length);
  await it.say('help: run: touch no.txt');
  await it.asks(3);
  await it.chat.agent.answer(it.of('ask')[2]!.askId, { ...no, note: 'leave it' });
  await it.until('it has heard why', () => standIn.asked.some(({ whole }) => whole.includes('leave it')));
  await it.until('all is over', () => it.of('turn-over').length === it.of('turn-began').length);
  assert.deepEqual([existsSync(path.join(it.start.folder, 'no.txt')), faultsOf(it.chat.events)], [false, []]);
});

test('a question of the agent is answered in the chat, or over there', { skip }, async (t) => {
  const it = await open(t);
  await it.say('ask: Which one?');
  await it.asks(1);
  const { ask, askId } = it.of('ask')[0]!;
  assert.ok(ask.kind === 'question');
  const [question] = ask.questions;
  assert.deepEqual([question!.text, question!.options.map(({ label }) => label), question!.many, question!.free], ['Which one?', ['red', 'blue'], false, true]);
  await it.chat.agent.answer(askId, { kind: 'replies', replies: { [question!.id]: { options: [question!.options[1]!.id], text: 'a dark one' } } });
  await it.turns(1);
  assert.ok(['blue', 'a dark one'].every((word) => standIn.asked.at(-1)!.whole.includes(word)));
  await it.type('ask: And now?');
  await it.asks(2);
  await it.until('the same over there', () => it.terminal.text().includes('Write-in'));
  it.terminal.type('\r');
  await it.turns(2);
  assert.deepEqual(it.of('ask-over').map(({ answer }) => answer?.kind ?? null), ['replies', null]);
});

test('the chat stops a turn of either side, also in the moment in which it begins, and the next message is a turn of its own', { skip }, async (t) => {
  const it = await open(t);
  await it.type('hold: over there');
  await it.works('hold: over there');
  await it.chat.agent.stop();
  await it.turns(1);
  await it.say('hold: over here');
  await it.chat.agent.stop();
  await it.turns(2);
  await it.chat.agent.stop();
  await it.say('say: and on');
  await it.turns(3);
  assert.deepEqual([it.ends(), it.answered().at(-1)], [['stopped', 'stopped', 'done'], 'and on']);
  assert.deepEqual(faultsOf(it.chat.events), []);
});

test('a stop while something is asked closes the question on both sides, and nothing is done', { skip }, async (t) => {
  const it = await open(t);
  await it.type('run: touch never.txt');
  await it.asks(1);
  await it.chat.agent.stop();
  await it.turns(1);
  assert.deepEqual([it.ends(), it.of('ask-over').map(({ answer }) => answer), existsSync(path.join(it.start.folder, 'never.txt'))], [['stopped'], [null], false]);
});

test('a stop while a subagent asks something ends the work of both, and nothing is done', { skip }, async (t) => {
  const it = await open(t);
  await it.say('help: run: touch never.txt');
  await it.asks(1);
  await it.chat.agent.stop();
  await it.until('both are over', () => it.of('turn-over').length === it.of('turn-began').length);
  assert.equal(it.ends()[0], 'stopped');
  await it.say('say: and on');
  await it.until('it goes on', () => it.answered().at(-1) === 'and on' && it.of('turn-over').length === it.of('turn-began').length);
  assert.deepEqual([it.of('ask-over').map(({ answer }) => answer), existsSync(path.join(it.start.folder, 'never.txt')), faultsOf(it.chat.events)], [[null], false, []]);
});

test('what is sent while the agent works is read once and under its own id, in the same turn or in one of its own', { skip }, async (t) => {
  const it = await open(t);
  await it.type('run: touch first.txt');
  await it.asks(1);
  const steered = it.chat.message('say: second');
  await it.chat.agent.steer!(steered);
  assert.deepEqual(it.said(), ['run: touch first.txt']);
  await it.chat.agent.answer(it.of('ask')[0]!.askId, yes);
  await it.turns(1);
  assert.deepEqual([it.said(), it.answered()], [['run: touch first.txt', 'say: second'], ['second']]);
  assert.equal(it.of('words').find(({ full }) => full === 'say: second')!.itemId, steered.id);
  assert.ok(it.terminal.text().includes('>say:second'));

  await it.say('hold: third');
  await it.works('hold: third');
  const late = it.chat.message('say: fourth');
  await it.chat.agent.steer!(late);
  standIn.go();
  await it.turns(3);
  assert.deepEqual([it.said().slice(2), it.answered().slice(1)], [['hold: third', 'say: fourth'], ['third', 'fourth']]);
  assert.equal(it.of('words').find(({ full }) => full === 'say: fourth')!.itemId, late.id);
  assert.deepEqual([it.ends(), faultsOf(it.chat.events)], [['done', 'done', 'done'], []]);
});

test('what goes on behind the turn holds it open, wakes the agent, and the turn ends once', { skip }, async (t) => {
  const it = await open(t);
  await it.say('call: run_command {"CommandLine":"sleep 1; echo late","WaitMsBeforeAsync":500,"toolSummary":"wait"}');
  await it.asks(1);
  await it.chat.agent.answer(it.of('ask')[0]!.askId, yes);
  await it.turns(1);
  assert.deepEqual([it.answered().length, it.of('act').at(-1)!.state, it.ends()], [2, 'ok', ['done']]);
  // A subagent that is spoken to again in a later turn works again, also after a stop.
  await it.say('help: run: touch one.txt');
  await it.asks(2);
  await it.chat.agent.stop();
  await it.turns(2);
  await it.say('help: run: touch two.txt');
  await it.asks(3);
  await it.chat.agent.answer(it.of('ask').at(-1)!.askId, yes);
  await it.until('it is done', () => existsSync(path.join(it.start.folder, 'two.txt')) && it.of('turn-over').length === it.of('turn-began').length);
  // The end of the first one may wake the agent, which has a word to say to that and nothing to do.
  assert.deepEqual([existsSync(path.join(it.start.folder, 'one.txt')), it.ends().slice(0, 2), faultsOf(it.chat.events)], [false, ['done', 'stopped'], []]);
});

test('what is typed over there while it works is a turn of its own, once', { skip }, async (t) => {
  const it = await open(t);
  await it.say('hold: first');
  await it.works('hold: first');
  await it.type('say: second');
  standIn.go();
  await it.turns(2);
  assert.deepEqual([it.said(), it.answered(), it.ends(), faultsOf(it.chat.events)], [['hold: first', 'say: second'], ['first', 'second'], ['done', 'done'], []]);
});

test('the context is compacted from the chat, once and as the person\'s wish, and not while the agent works', { skip }, async (t) => {
  const it = await open(t);
  await it.say('say: one');
  await it.turns(1);
  await it.chat.agent.fold!();
  await it.turns(2);
  assert.deepEqual([it.ends(), it.of('folded').map(({ reason, summary, blurs }) => [reason, Boolean(summary), blurs]), it.said()], [['done', 'done'], [['person', true, true]], ['say: one']]);
  await it.say('hold: two');
  await it.works('hold: two');
  await assert.rejects(it.chat.agent.fold!(), { code: 'busy' });
  standIn.go();
  await it.turns(3);
  assert.deepEqual([it.said().at(-1), it.of('folded').length, faultsOf(it.chat.events)], ['hold: two', 1, []]);
});

test('a mode the program does not have here is not said to be the one of the chat', { skip }, async (t) => {
  // With a key and no account there is no `auto`.
  const it = await open(t, { options: { model: null, effort: null, permission: 'auto', fast: false } });
  assert.equal(it.of('options').at(-1)?.permission, 'ask');
  await it.say('run: touch asked.txt');
  await it.asks(1);
  await it.chat.agent.answer(it.of('ask')[0]!.askId, no);
  await it.turns(1);
  assert.equal(existsSync(path.join(it.start.folder, 'asked.txt')), false);
});

test('a stop takes what waits with it, and the next message is heard alone', { skip }, async (t) => {
  const it = await open(t);
  await it.say('hold: first');
  await it.works('hold: first');
  await it.chat.agent.steer!(it.chat.message('say: never read'));
  await it.chat.agent.stop();
  await it.turns(1);
  await it.say('say: after');
  await it.turns(2);
  assert.deepEqual([it.said(), it.answered().at(-1), it.ends()], [['hold: first', 'say: after'], 'after', ['stopped', 'done']]);
});

test('a message that was not read comes back, the one behind it stays, and of one that was read that is said', { skip }, async (t) => {
  const it = await open(t);
  const first = it.chat.message('hold: first');
  await it.chat.agent.send(first);
  await it.works('hold: first');
  const [back, stays] = ['say: back', 'say: stays'].map((text) => it.chat.message(text));
  await it.chat.agent.steer!(back!);
  await it.chat.agent.steer!(stays!);
  assert.deepEqual([await it.chat.agent.takeBack!(first.id), await it.chat.agent.takeBack!(back!.id)], [false, true]);
  standIn.go();
  await it.turns(2);
  assert.deepEqual([it.said(), await it.chat.agent.takeBack!(stays!.id)], [['hold: first', 'say: stays'], false]);
});

test('model, effort and permission hold on both sides, whoever chose them, and the settings of the person stay as they are', { skip }, async (t) => {
  const before = readFileSync(settings);
  const it = await open(t, { options: { model: 'gemini-4-carbon', effort: 'low', permission: 'ask', fast: false } });
  const last = () => { const { model, effort } = standIn.asked.at(-1)!; return [model, effort]; };
  await it.say('say: a');
  await it.turns(1);
  assert.deepEqual(last(), ['gemini-4-carbon', 'low']);
  await it.type('say: b');
  await it.turns(2);
  assert.deepEqual([last(), it.of('options')], [['gemini-4-carbon', 'low'], []]);

  await it.chat.agent.change!({ model: 'gemini-4-hydrogen', effort: 'medium' });
  await it.until('it is there again', () => /Hydrogen·medium/.test(it.terminal.text()));
  await it.say('say: c');
  await it.turns(3);
  assert.deepEqual(last(), ['gemini-4-hydrogen', 'medium']);
  await it.type('say: d');
  await it.turns(4);
  assert.deepEqual(last(), ['gemini-4-hydrogen', 'medium']);

  await it.chat.agent.change!({ permission: 'edits' });
  const file = (name: string) => path.join(it.start.folder, name);
  await it.say(`write: ${file('here.txt')}`);
  await it.turns(5);
  await it.until('it is there again', () => it.terminal.text().includes('accept-edits'));
  await it.type(`write: ${file('there.txt')}`);
  await it.turns(6);
  assert.deepEqual([it.of('ask').length, existsSync(file('here.txt')), existsSync(file('there.txt'))], [0, true, true]);
  await it.chat.agent.change!({ permission: 'ask' });
  await it.say(`write: ${file('asked.txt')}`);
  await it.asks(1);
  await it.chat.agent.answer(it.of('ask')[0]!.askId, no);
  await it.turns(7);
  assert.equal(existsSync(file('asked.txt')), false);
  await it.chat.agent.change!({ permission: 'free' });
  await it.type('run: touch free.txt');
  await it.turns(8);
  assert.deepEqual([it.of('ask').length, existsSync(file('free.txt'))], [1, true]);
  // By hand over there: the key goes round its modes, and what is half written comes along when the chat chooses.
  await it.chat.agent.change!({ permission: 'ask' });
  it.terminal.type('\x1b[Z');
  await it.until('the chat follows', () => it.of('options').at(-1)?.permission === 'edits');
  await it.write('say: half');
  await it.chat.agent.change!({ permission: 'ask' });
  it.terminal.type(' and more\r');
  await it.turns(9);
  assert.equal(it.said().at(-1), 'say: half and more');
  assert.deepEqual([readFileSync(settings), it.said().length], [before, 9]);
  assert.deepEqual(faultsOf(it.chat.events), []);
});

test('a plan made on either side is agreed to in the chat, which then asks before it writes, also over there', { skip }, async (t) => {
  const it = await open(t, { options: { model: null, effort: null, permission: 'plan', fast: false } });
  await it.type('say: Think, then sing');
  await it.asks(1);
  assert.deepEqual([it.said(), it.of('ask')[0]!.ask, it.of('turn-over').length], [['say: Think, then sing'], { kind: 'plan', text: 'Think, then sing' }, 0]);
  assert.match(standIn.asked.at(-1)!.whole, /<PLAN>/);
  // Whoever goes on writing over there has not agreed to it.
  await it.type('say: Better hum');
  await it.asks(2);
  await it.say('say: Whistle');
  await it.asks(3);
  assert.deepEqual([it.of('ask-over').map(({ answer }) => answer), it.said().at(-1), it.of('options')], [[null, null], 'say: Whistle', []]);
  it.terminal.forget();
  await it.chat.agent.answer(it.of('ask')[2]!.askId, { kind: 'plan', agreed: true });
  await it.turns(4);
  assert.deepEqual([it.of('options').map(({ permission }) => permission), standIn.asked.at(-1)!.words, it.said().length], [['ask'], 'Implement the plan.', 3]);
  await it.until('it stands in the other mode', () => /shortcuts\w?Gemini/.test(it.terminal.text()));
  await it.type(`write: ${path.join(it.start.folder, 'w.txt')}`);
  await it.asks(4);
  await it.chat.agent.answer(it.of('ask')[3]!.askId, no);
  await it.turns(5);
  assert.deepEqual([existsSync(path.join(it.start.folder, 'w.txt')), faultsOf(it.chat.events)], [false, []]);
});

test('another conversation in the terminal does not come into the chat, that is said once, and the chat goes on', { skip }, async (t) => {
  const data = realpathSync(newFolder());
  writeFileSync(path.join(data, 'key'), 'secret');
  const it = await open(t, { closed: [{ folder: data, open: [], secrets: [] }] });
  await it.type('/clear');
  await it.until('that is said', () => it.of('said').some(({ text }) => text.startsWith('The terminal has gone on to another conversation.')));
  await it.type('say: something private');
  await it.until('it is answered there', () => standIn.asked.at(-1)!.words === 'say: something private');
  // The box is that of the other one now.
  await assert.rejects(it.say('say: still here'), { code: 'not-taken' });
  assert.deepEqual([it.of('words'), it.of('turn-began'), it.of('said').length], [[], [], 1]);
  // What the chat may not see its program does not see there either.
  await it.type(`call: read_file {"Path":"${path.join(data, 'key')}"}`);
  await it.until('it is refused', () => standIn.asked.at(-1)!.turn > 0 && standIn.asked.at(-1)!.words.startsWith('call: read_file'));
  assert.deepEqual([standIn.asked.at(-1)!.whole.includes('secret'), it.of('ask').length], [false, 0]);
  // Nor does a subagent of it.
  await it.type(`help: write: ${path.join(data, 'new')}`);
  await it.until('its subagent is refused', () => standIn.asked.some(({ words, turn }) => words === `write: ${path.join(data, 'new')}` && turn > 0));
  assert.deepEqual([existsSync(path.join(data, 'new')), it.of('ask').length, it.of('said').length], [false, 0, 1]);
});

test('whoever ends the program ends the turn, and the chat goes on without a terminal on the same session', { skip }, async (t) => {
  const it = await open(t);
  await it.type('hold: on');
  await it.works('hold: on');
  signal(it.terminal.pid!, 'SIGKILL');
  await it.turns(1);
  assert.deepEqual([it.ends(), await it.chat.end()], [['stopped'], []]);
  assert.equal(programs(), 0);
  const { inTerminal: _, ...start } = it.start;
  const next = await Chat.open(adapter, { ...start, resume: { agentSession: it.agentSession, asNew: false } });
  await next.turn('say: without it');
  assert.ok(standIn.asked.at(-1)!.whole.includes('say: hello you'));
  assert.deepEqual([next.of('words').map(({ full, add }) => full ?? add), await next.end()], [['say: without it', 'without it'], []]);
});

test('a chat that closes in the middle of a turn leaves no process and nothing of its own behind', { skip }, async (t) => {
  const it = await open(t);
  await it.say('hold: on');
  await it.works('hold: on');
  assert.equal(programs(), 1);
  assert.deepEqual([await it.chat.end(), it.ends()], [[], ['stopped']]);
  assert.deepEqual([programs(), readdirSync(it.start.scratch!)], [0, []]);
});

test('a chat that closes at the moment the program before it is gone, as while the model changes, begins no other one', { skip }, async (t) => {
  const it = await open(t);
  const { beside } = it.terminal;
  const { end, show } = beside;
  let closing: Promise<unknown> | undefined;
  let begun = 0;
  beside.show = (run) => (begun++, show(run));
  beside.end = async () => {
    await end();
    closing ??= it.chat.end();
  };
  await assert.rejects(it.chat.agent.change!({ effort: 'high' }), { code: 'agent-gone' });
  await closing;
  assert.deepEqual([begun, programs()], [0, 0]);
});

test('what the person had begun to write is said in the chat when the program does not come again after a change', { skip }, async (t) => {
  const it = await open(t);
  await it.write('half a line');
  it.terminal.beside.show = async () => { throw new Error('There is no room for a terminal.'); };
  await assert.rejects(it.chat.agent.change!({ effort: 'high' }), /no room/);
  assert.ok(it.of('said').some(({ text }) => /did not open again in the terminal.*half a line/.test(text)), JSON.stringify(it.of('said')));
});

test('the tools of the chat are there, a picture and a folder beside its own arrive, and what the agent has to be told once', { skip }, async (t) => {
  const calls: string[] = [];
  const tools = http.createServer(async (request, response) => {
    let text = '';
    for await (const part of request.setEncoding('utf8')) text += part;
    if (request.headers.authorization !== 'Bearer key' || request.method !== 'POST') return void response.writeHead(405).end();
    const { id, method, params } = JSON.parse(text);
    if (id === undefined) return void response.writeHead(202).end();
    if (method === 'tools/call') calls.push(params.name);
    const result = method === 'initialize' ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'cindertrack', version: '1' } }
      : method === 'tools/list' ? { tools: [{ name: 'goal_look', description: 'Looks', inputSchema: { type: 'object', properties: {} } }] } : { content: [{ type: 'text', text: 'seen it' }] };
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }));
  });
  await new Promise<void>((resolve) => tools.listen(0, '127.0.0.1', resolve));
  t.after(() => { tools.closeAllConnections(); tools.close(); });
  const other = realpathSync(newFolder());
  writeFileSync(path.join(other, 'beside.txt'), 'from beside');
  const picture = path.join(other, 'dot.png');
  writeFileSync(picture, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  const it = await open(t, { moreFolders: [other], told: 'Sing softly.', tools: { address: `http://127.0.0.1:${(tools.address() as AddressInfo).port}/mcp`, token: 'key', names: ['goal_look'] } });
  await it.say('say: look', { files: [{ id: newId(), name: 'dot.png', path: picture, mime: 'image/png', bytes: 70 }] as unknown as Outgoing['files'] });
  await it.turns(1);
  assert.deepEqual([standIn.asked.at(-1)!.whole.includes('Sing softly.'), standIn.asked.at(-1)!.words.endsWith(picture), it.said()], [true, true, ['say: look']]);
  // It opens the picture itself, and asks nothing about the folders of the chat.
  await it.say(`call: read_file {"Path":"${picture}"}`);
  await it.turns(2);
  await it.say(`call: read_file {"Path":"${path.join(other, 'beside.txt')}"}`);
  await it.turns(3);
  assert.deepEqual([/inline_?[dD]ata/.test(standIn.asked.at(-1)!.whole), standIn.asked.at(-1)!.whole.includes('from beside'), it.of('ask').length], [true, true, 0]);
  const tool = standIn.asked.at(-1)!.tools.find((name) => name.endsWith('goal_look'));
  // The program itself wants a word of what each call is for.
  await it.say(`call: ${tool} {"toolSummary":"look"}`);
  await it.turns(4);
  assert.deepEqual([calls, it.of('ask').length, it.of('act').at(-1)!.act], [['goal_look'], 0, { kind: 'other', name: 'mcp_cindertrack_goal_look', input: { toolSummary: 'look' } }]);
});

test('an effort that is chosen without a model holds for the one of the conversation, and a model that is not there is said', { skip }, async (t) => {
  const it = await open(t, { options: { model: null, effort: 'low', permission: 'ask', fast: false } });
  const { model } = standIn.asked.at(-1)!;
  await it.say('say: softly');
  await it.turns(1);
  assert.deepEqual([standIn.asked.at(-1)!.model, standIn.asked.at(-1)!.effort], [model, 'low']);
  const { pid } = it.terminal;
  await assert.rejects(it.chat.agent.change!({ model: 'gemini-0' }), { code: 'no-model' });
  await it.say('say: as before');
  await it.turns(2);
  assert.deepEqual([standIn.asked.at(-1)!.model, it.terminal.pid], [model, pid]);
});

test('a terminal that cannot open is said in words', { skip }, async () => {
  const start = startOf({ inTerminal: true });
  const beside = (program: string) => ({ show: () => new Promise<void>((resolve) => (program === 'ends' ? resolve() : undefined)), press: async () => true, hold: async () => {}, end: async () => {} });
  await assert.rejects(adapter.open(start, () => {}, beside('ends')), { code: 'no-session' });
  const again = { ...start, resume: { agentSession: 'e0000000-0000-4000-8000-000000000000', asNew: false } };
  await assert.rejects(adapter.open(again, () => {}, beside('ends')), { code: 'agent-gone', message: 'Antigravity ended in its terminal before it was ready.' });
  await assert.rejects(adapter.open(again, () => {}, { ...beside('ends'), show: () => Promise.reject(Object.assign(new Error('No terminal here'), { code: 'no-terminal' })) }), { code: 'no-terminal' });
});

test('nothing went to anybody else', { skip }, () => {
  // Its program looks for news of its maker and for plugins by itself, as it does for everybody. None of that left this computer.
  assert.deepEqual(standIn.strange.filter((one) => !one.startsWith('CONNECT ')), []);
});
