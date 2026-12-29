// A chat of ours that goes on in the agent's own program and comes back. With the real `claude` and `pi`, on a stand-in for their providers.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { isDeepStrictEqual, promisify } from 'node:util';

import { acpAdapter } from '../../../adapters/acp/index.ts';
import { hermes } from '../../../adapters/acp/profiles/hermes.ts';
import { storeIn } from '../../../adapters/acp/tests/hermes-store.ts';
import { claude } from '../../../adapters/claude/index.ts';
import { openWorld as openClaude } from '../../../adapters/claude/tests/world.ts';
import type { Adapter, OutsideEvent } from '../../../adapters/contract.ts';
import { pi } from '../../../adapters/pi/index.ts';
import { noPi, withoutKeys } from '../../../adapters/pi/tests/help.ts';
import { standIn as openPi } from '../../../adapters/pi/tests/stand-in.ts';
import { signal } from '../../../adapters/processes.ts';
import { scriptedAdapter, type Script, type Step } from '../../../adapters/testkit/scripted.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { openStore } from '../../store/open.ts';
import { goesOnIn } from '../goes-on.ts';
import { folding } from '../outside.ts';
import { isDeep } from '../../../adapters/testkit/deep.ts';
import { dice } from './dice.ts';
import { openWorld, options, until, type World } from './world.ts';

const { environment, standIn } = await openClaude();
/** A turn in the agent's own program, as in a terminal of the person. */
async function terminal(program: string, words: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<void> {
  const run = promisify(execFile)(program, words, { cwd, env });
  run.child.stdin!.end();
  await run;
}
const notes = (w: World, chatId: string) => w.of(chatId, 'said').map(({ body }) => body.text);

test('a turn made in a terminal while our Claude rests stands in the chat once, and the agent knows it', async (t) => {
  const w = await openWorld(t, {}, { environment: () => environment, outsideOf: [claude] });
  const chatId = await w.begin('say: One', { adapter: 'claude' });
  await w.turns(chatId, 1);
  const runner = await w.pidOf(chatId);
  const { agentSession } = w.chat(chatId);

  await terminal('claude', ['-p', '--resume', agentSession!, 'say: MANGO'], w.work, environment);
  await w.send(chatId, 'say: Two');
  await w.turns(chatId, 3);
  assert.deepEqual(w.said(chatId), ['> say: One', 'One', '> say: MANGO', 'MANGO', '> say: Two', 'Two']);
  assert.match(JSON.stringify(standIn.asked.findLast(({ body }) => JSON.stringify(body.messages).includes('say: Two'))!.body.messages), /say: MANGO/, 'it knows what was said there');
  assert.notEqual(await w.pidOf(chatId), runner, 'a process that knows it');
  assert.deepEqual([w.chat(chatId).agentSession, notes(w, chatId).length], [agentSession, 1]);

  // Once more, and this time the page is opened first; twice, as by two devices.
  await terminal('claude', ['-p', '--resume', agentSession!, 'say: KIWI'], w.work, environment);
  await Promise.all([w.core.bring(chatId), w.core.bring(chatId)]);
  assert.deepEqual(w.said(chatId).slice(-4), ['> say: Two', 'Two', '> say: KIWI', 'KIWI']);
  await w.core.bring(chatId);
  await w.send(chatId, 'say: Three');
  await w.turns(chatId, 5);
  assert.deepEqual(w.said(chatId).slice(-4), ['> say: KIWI', 'KIWI', '> say: Three', 'Three']);
  assert.match(JSON.stringify(standIn.asked.findLast(({ body }) => JSON.stringify(body.messages).includes('say: Three'))!.body.messages), /say: KIWI/);
  await w.restart();
  await w.core.bring(chatId);
  assert.equal(w.said(chatId).length, 10, 'and nothing is doubled after a restart');
});

test('Claude is written to here and in a terminal at the same time: both are seen, and it is said what the agent does not know', async (t) => {
  const w = await openWorld(t, {}, { environment: () => environment, outsideOf: [claude] });
  const chatId = await w.begin('say: One', { adapter: 'claude' });
  await w.turns(chatId, 1);
  await w.send(chatId, 'hang');
  await until('it speaks', () => w.chat(chatId).turnId);
  const { file } = (await claude.outsideChat!(w.chat(chatId).agentSession!, environment))!;
  await until('its message is in the file', () => fs.readFileSync(file, 'utf8').includes('"hang"'));
  await terminal('claude', ['-p', '--resume', w.chat(chatId).agentSession!, 'say: PAPAYA'], w.work, environment);
  await w.act({ type: 'stop', chatId });
  await w.turns(chatId, 2);
  await until('it is said', () => notes(w, chatId).length === 2);
  assert.deepEqual(w.said(chatId), ['> say: One', 'One', '> hang', 'hanging ', '> say: PAPAYA', 'PAPAYA']);
  assert.deepEqual(w.of(chatId, 'turn').map(({ body }) => body.how), ['done', 'stopped', 'done']);
  assert.match(notes(w, chatId)[1]!, /in two places.*say: PAPAYA/);
  const runner = await w.pidOf(chatId);
  await w.send(chatId, 'say: After');
  await w.turns(chatId, 4);
  const asked = JSON.stringify(standIn.asked.findLast(({ body }) => JSON.stringify(body.messages).includes('say: After'))!.body.messages);
  assert.deepEqual([asked.includes('hang'), asked.includes('PAPAYA')], [true, false], 'just as it is said');
  assert.deepEqual([await w.pidOf(chatId), notes(w, chatId).length], [runner, 2], 'no new process for it, and said once');
});

test('the same with Pi', { skip: noPi }, async (t) => {
  withoutKeys();
  const world = await openPi({ one: [{ say: 'eins' }], LYCHEE: [{ say: 'zwei' }], three: [{ say: 'drei' }] });
  t.after(() => world.close());
  const env = { PATH: process.env.PATH, ...world.environment };
  const w = await openWorld(t, {}, { environment: () => env, outsideOf: [pi] });
  const chatId = await w.begin('one', { adapter: 'pi', options: { ...options, model: 'house/small', permission: 'free' } });
  await w.turns(chatId, 1);
  await terminal('pi', ['--session', w.chat(chatId).agentSession!, '--model', 'house/small', '-p', 'LYCHEE'], w.work, env);
  await w.send(chatId, 'three');
  await w.turns(chatId, 3);
  assert.deepEqual(w.said(chatId), ['> one', 'eins', '> LYCHEE', 'zwei', '> three', 'drei']);
  assert.match(JSON.stringify(world.bodies.at(-1).messages), /LYCHEE/);
});

/** A world whose scripted agent keeps a file, of which the test decides what it tells. `later`: what stands in a turn besides, each with its time and place. */
async function madeUp(t: TestContext, script: Script = {}, more: Partial<Adapter> = {}) {
  const world = {} as { w: World; turns: { id: string; words: string; at: number; answer: string | null; later?: OutsideEvent[] }[]; apart: { at: number; text: string }[]; size: number };
  Object.assign(world, { turns: [], apart: [], size: 1 });
  const found = (agentSession: string) => ({ agentSession, folder: '/', title: null, named: false, file: path.join(world.w.root, 'file'), size: world.size, createdAt: 1, changedAt: 1 });
  const adapter: Adapter = {
    ...scriptedAdapter(),
    ...more,
    async *outsideChats() {},
    outsideChat: async (session) => found(session),
    async outsidePage() {
      const events = world.turns.flatMap(({ id, words, at, answer, later = [] }, place): OutsideEvent[] => [
        { at, place: place * 10, event: { type: 'turn-began', turnId: id } }, ...(words ? [{ at, place: place * 10, event: { type: 'words', itemId: `${id}-asked`, who: 'person', full: words } }] as OutsideEvent[] : []),
        ...(answer === null ? later : [
          ...(answer ? [{ at: at + 1, place: place * 10 + 1, event: { type: 'words', itemId: `${id}-said`, who: 'agent', full: answer } }] : []), ...later,
          { at: later.at(-1)?.at ?? at + 1, place: later.at(-1)?.place ?? place * 10 + 1, event: { type: 'turn-over', turnId: id, how: 'done' } },
        ] as OutsideEvent[]),
      ]);
      return { events, from: 0, apart: world.apart.map((one) => ({ ...one, place: 1_000 })) };
    },
  };
  world.w = await openWorld(t, script, { outsideOf: [adapter] });
  fs.writeFileSync(path.join(world.w.root, 'file'), '');
  return world;
}

test('while somebody is at work there the message waits and it is said; sent all the same it goes', async (t) => {
  const world = await madeUp(t);
  const { w } = world;
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  world.turns = [{ id: 'f1', words: 'one', at: w.of(chatId, 'turn')[0]!.at, answer: 'one' }];
  await w.core.bring(chatId);
  world.turns.push({ id: 'f2', words: 'over there', at: Date.now() + 60_000, answer: null });
  world.size = 20;
  await w.send(chatId, 'two');
  await until('it is held', () => w.line(chatId).queueHeld);
  assert.deepEqual([w.said(chatId), notes(w, chatId).length], [['> one', 'one'], 1]);
  assert.match(notes(w, chatId)[0]!, /at work in this chat/);

  // There it came to its end: what was said is brought in, then ours goes.
  world.turns[1]!.answer = 'yes';
  world.size = 30;
  await w.act({ type: 'queue-go-on', chatId });
  await w.turns(chatId, 3);
  assert.deepEqual(w.said(chatId), ['> one', 'one', '> over there', 'yes', '> two', 'two']);

  world.turns.push({ id: 'f3', words: 'two', at: w.of(chatId, 'turn').at(-1)!.at, answer: 'two' }, { id: 'f4', words: 'and again', at: Date.now() + 120_000, answer: null });
  world.size = 40;
  await w.send(chatId, 'three');
  await until('it is held', () => w.line(chatId).queueHeld);
  await w.act({ type: 'queue-go-on', chatId });
  await w.turns(chatId, 4);
  assert.deepEqual(w.said(chatId).slice(-2), ['> three', 'three'], 'the person chose to go on here');
});

/** A turn of ours that is cut in the middle, after it said and did something, and one in which the context is folded. */
const refused: Step[] = [{ type: 'turn-began', turnId: 'early-{n}' }, { step: 'person' }, { type: 'turn-over', turnId: 'early-{n}', how: 'failed', error: { code: 'busy', text: 'It is at work' } }];
const cutShort: Script = {
  cut: [
    { type: 'turn-began', turnId: 'ours-{n}' }, { step: 'person' }, { type: 'words', itemId: 'said-{n}', who: 'agent', full: 'I look' },
    { type: 'act', itemId: 'did-{n}', act: { kind: 'run', command: 'ls' }, state: 'ok' }, { step: 'crash', of: 'runner' },
  ],
  'too early': refused, 'cut, too early': refused,
  '/compact': [{ type: 'turn-began', turnId: 'fold-{n}' }, { step: 'person' }, { type: 'folded', itemId: 'folded-{n}', reason: 'person' }, { type: 'turn-over', turnId: 'fold-{n}', how: 'done' }],
};
const says = (at: number, place: number, full: string): OutsideEvent => ({ at, place, event: { type: 'words', itemId: `later-${place}`, who: 'agent', full } });
async function cutIn(t: TestContext, goesOnAlone?: true, before?: string) {
  const world = await madeUp(t, cutShort, { abilities: { ...scriptedAdapter().abilities, goesOnAlone } });
  const chatId = await world.w.begin('one');
  await world.w.turns(chatId, 1);
  world.turns = [{ id: 'f1', words: 'one', at: world.w.of(chatId, 'turn')[0]!.at, answer: 'one' }];
  await world.w.core.bring(chatId);
  if (before) await world.w.send(chatId, before);
  if (before) await world.w.turns(chatId, 2);
  await world.w.send(chatId, 'cut');
  await world.w.turns(chatId, before ? 3 : 2);
  const { at, body } = world.w.of(chatId, 'turn').at(-1)!;
  assert.equal(body.how, 'lost');
  const readTo = () => world.w.store.outside.get('scripted', world.w.chat(chatId).agentSession!)!.readTo;
  return { ...world, world, chatId, began: at, cut: body.endedAt!, readTo };
}

for (const goesOnAlone of [undefined, true] as const) {
  test(`after a cut turn our own compacting is no news${goesOnAlone ? ', also where a service goes on without us' : ' of an agent that ended with our process'}`, async (t) => {
    const { w, world, chatId, began } = await cutIn(t, goesOnAlone);
    await w.send(chatId, '/compact');
    await w.turns(chatId, 3);
    const { at } = w.of(chatId, 'folded')[0]!;
    // The agent has no turn for it: it stands in the one before.
    world.turns.push({ id: 'f2', words: 'cut', at: began, answer: 'I look', later: [{ at, place: 12, event: { type: 'folded', itemId: 'there', reason: 'person' } }] });
    world.size = 20;
    await w.core.bring(chatId);
    assert.deepEqual([notes(w, chatId), w.of(chatId, 'turn').length, w.of(chatId, 'folded').length, w.chat(chatId).runStale], [[], 3, 1, false]);
  });
}

test('what an agent that ended with our process has in its file behind the cut stays as it is, as it always did', async (t) => {
  const { w, world, chatId, began, cut } = await cutIn(t);
  world.turns.push({ id: 'f2', words: 'cut', at: began, answer: 'I look', later: [says(cut + 50, 12, 'a last word')] });
  world.size = 20;
  await w.core.bring(chatId);
  assert.deepEqual([w.said(chatId).slice(-2), notes(w, chatId)], [['> cut', 'I look'], []]);
});

test('a service that goes on without us: each thing it says after the cut comes in once, whatever was read before', async (t) => {
  const { w, world, chatId, began, cut } = await cutIn(t, true);
  const later = [
    // Seen already, though the agent wrote it down a moment later.
    says(cut + 1, 11, 'I look'), { at: cut + 2, place: 12, event: { type: 'act', itemId: 'did-there', act: { kind: 'run', command: 'ls', note: 'Lists' }, state: 'ok' } } as OutsideEvent,
    says(cut + 60, 13, 'first'),
  ];
  world.turns.push({ id: 'f2', words: 'cut', at: began, answer: '', later });
  world.size = 14;
  await w.core.bring(chatId);
  assert.deepEqual([w.said(chatId).slice(-3), w.of(chatId, 'act').length], [['> cut', 'I look', 'first'], 1]);
  later.push(says(cut + 90, 15, 'second'));
  world.size = 16;
  await w.core.bring(chatId);
  await w.core.bring(chatId);
  assert.deepEqual(w.said(chatId).slice(-3), ['I look', 'first', 'second']);
});

test('a service that goes on without us: what it says while a message of ours is refused is not lost', async (t) => {
  const { w, world, chatId, began, readTo } = await cutIn(t, true);
  world.turns.push({ id: 'f2', words: 'cut', at: began, answer: null });
  world.size = 12;
  await w.core.bring(chatId);
  assert.equal(readTo(), 10, 'it is read again');
  await w.send(chatId, 'too early');
  await w.turns(chatId, 3);
  const { at, body } = w.of(chatId, 'turn')[2]!;
  assert.equal(body.how, 'failed');
  Object.assign(world.turns[1]!, { answer: 'I look', later: [says(at, 14, 'done now')] });
  world.size = 15;
  await w.core.bring(chatId);
  assert.deepEqual(w.said(chatId).slice(-2), ['> too early', 'done now']);
});

test('a service that goes on without us: one with the same words that was refused just before does not stand in the place of the turn that was cut', async (t) => {
  const { w, world, chatId, began } = await cutIn(t, true, 'cut, too early');
  world.turns.push({ id: 'f2', words: 'cut', at: began, answer: 'I look', later: [says(Date.now(), 14, 'done now')] });
  world.size = 15;
  await w.core.bring(chatId);
  assert.equal(w.said(chatId).at(-1), 'done now');
});

/**
 * The rule behind the tests above, on a store alone: whatever a service writes after a cut stands in the chat once, and is never read past. The service does
 * one turn at a time and goes on with it at every step; `look`: the chat is opened after each step, or only in the end.
 */
function history(steps: readonly string[], pace: number, look: boolean) {
  const store = openStore('');
  store.projects.add({ id: 'p', name: '', path: '/', missing: false });
  store.chats.add({ id: 'c', projectId: 'p', title: '', adapter: 'service', options, folder: '/', createdAt: 1, agentSession: 's' });
  store.beginRun('c', 'run');
  let [now, seq, count] = [1_000_000, 0, 0];
  const file: OutsideEvent[] = [];
  /** What the service is at, and all that has to be read in the end. */
  let atWork: string | null = null;
  const wanted: string[] = [];
  const tell = (...events: AgentEvent[]) => void store.foldEvents('c', 0, events.map((event) => ({ seq: ++seq, at: (now += 5), event })));
  const write = (event: OutsideEvent['event'], at = (now += 5)) => void file.push({ at, place: file.length + 1, event });
  const name = (sign: string) => `${sign}${++count}`;
  /** Without words it is a picture. */
  const asked = (text: string) => ({ type: 'words', itemId: name('m'), who: 'person', full: text, ...(!text && { files: [{ name: 'a.png', mime: 'image/png', path: '/a.png', bytes: 1 }] }) }) as const;
  const begins = (text: string) => {
    atWork = name('f');
    write({ type: 'turn-began', turnId: atWork });
    write(asked(text), now);
  };
  const saysThere = (text = name('late ')) => {
    wanted.push(text);
    write({ type: 'words', itemId: name('w'), who: 'agent', full: text });
    return text;
  };
  const endsThere = () => void (atWork = null);
  /** The end of a turn stands behind all that is in it, also what an order wrote there later; of the one it is at it does not stand there yet. */
  const pageOf = () => file.flatMap((one, index) => {
    const isLast = file[index + 1] === undefined || file[index + 1]!.event.type === 'turn-began';
    const began = file.slice(0, index + 1).findLast(({ event }) => event.type === 'turn-began')!.event as { turnId: string };
    return isLast && began.turnId !== atWork ? [one, { ...one, event: { type: 'turn-over', turnId: began.turnId, how: 'done' } } as OutsideEvent] : [one];
  });
  /** Its time is that of the last message before it, as Hermes has it. */
  const foldsThere = () => { wanted.push('folded'); write({ type: 'folded', itemId: name('f'), reason: 'full' }, file.findLast(({ event }) => event.type === 'words')?.at ?? now); };
  const ours = (turnId: string, text: string | null, ...events: AgentEvent[]) => {
    if (text !== null) wanted.push(`> ${text}`);
    tell({ type: 'turn-began', turnId }, ...(text === null ? [] : [asked(text)]), ...events);
  };
  const lost = () => { now += 5; store.runGone('c', now); };
  const goes = (from: string, to: string) => { store.stats.leaveTo('c', from); store.chats.change('c', { adapter: to, agentSession: to === 'service' ? 's' : 'o' }); };
  const refused = (turnId: string, text = name('refused ')) => ours(turnId, text, { type: 'turn-over', turnId, how: 'failed', error: { code: 'busy', text: '' } });
  /** A message the service takes, with the beginning of its answer; it is told here as it is written there. `written`: the words it writes down for an order. */
  const asks = (turnId: string, text: string, written = text) => {
    ours(turnId, text);
    begins(written);
    tell({ type: 'words', itemId: name('a'), who: 'agent', full: saysThere() });
  };
  /** Stop, and two seconds later the next message, which the service takes once it has let go of the first. */
  const stopsAndAsks = async (turnId: string, first: string, second: string, written = second) => {
    asks(turnId, first);
    tell({ type: 'turn-over', turnId, how: 'stopped' });
    saysThere();
    endsThere();
    now += 2_000;
    if (look) await goesOn.look('c');
    asks(`${turnId}-again`, second, written);
    endsThere();
    tell({ type: 'turn-over', turnId: `${turnId}-again`, how: 'done' });
  };
  const ways: Record<string, (turnId: string) => void | Promise<void>> = {
    async 'stopped, then the same at once'(turnId) { const text = name('ask '); await stopsAndAsks(turnId, text, text); },
    async 'stopped, then more words at once'(turnId) { const text = name('ask '); await stopsAndAsks(turnId, text, `${text}, but with tabs`); },
    async 'stopped, then fewer words at once'(turnId) { const text = name('ask '); await stopsAndAsks(turnId, `${text}, but with tabs`, text); },
    /** For that order the service writes down the old words again. */
    async 'stopped, then /retry at once, and one more that is lost'(turnId) {
      const text = name('ask ');
      await stopsAndAsks(turnId, text, '/retry', text);
      now += 1_000;
      if (look) await goesOn.look('c');
      asks(`${turnId}-last`, '/retry', text);
      lost();
    },
    /** The same words three times: cut, refused while the service is still at the first, and cut again. */
    async 'lost, then the same refused and lost'(turnId) {
      const text = name('ask ');
      asks(turnId, text);
      lost();
      now += 1_000;
      refused(`${turnId}-refused`, text);
      if (look) await goesOn.look('c');
      saysThere();
      endsThere();
      now += 1_000;
      if (look) await goesOn.look('c');
      asks(`${turnId}-again`, text);
      lost();
    },
    /** The person gives it to both: to another agent here, and to the service in a window of its own. */
    'another agent, the same in another window'(turnId) {
      const text = name('to both ');
      goes('service', 'other');
      ours(turnId, text, { type: 'words', itemId: name('a'), who: 'agent', full: 'of the other' });
      wanted.push('of the other', `> ${text}`);
      begins(text);
      saysThere();
      endsThere();
      tell({ type: 'turn-over', turnId, how: 'done' });
      goes('other', 'service');
    },
    done(turnId) { asks(turnId, name('ask ')); endsThere(); tell({ type: 'turn-over', turnId, how: 'done' }); },
    lost(turnId) { asks(turnId, name('ask ')); lost(); },
    gone(turnId) { asks(turnId, name('ask ')); tell({ type: 'turn-over', turnId, how: 'failed', error: { code: 'agent-gone', text: '' } }); },
    stopped(turnId) { asks(turnId, name('ask ')); tell({ type: 'turn-over', turnId, how: 'stopped' }); },
    picture(turnId) { asks(turnId, ''); lost(); },
    'steered, then lost'(turnId) {
      asks(turnId, name('ask '));
      const text = name('steer ');
      wanted.push(`> ${text}`);
      tell({ type: 'words', itemId: name('m'), who: 'person', full: text });
      lost();
      // It takes that only at its next step.
      now += 30_000;
      write({ type: 'words', itemId: name('w'), who: 'person', full: text });
    },
    'stopped while opening'(turnId) { ours(turnId, name('never '), { type: 'turn-over', turnId, how: 'stopped' }); },
    'another agent'(turnId) {
      goes('service', 'other');
      ours(turnId, name('other '));
      if (atWork) saysThere();
      now += pace;
      const text = name('of the other ');
      wanted.push(text);
      tell({ type: 'words', itemId: name('a'), who: 'agent', full: text }, { type: 'turn-over', turnId, how: 'done' });
      goes('other', 'service');
    },
    compacted(turnId) { ours(turnId, null); foldsThere(); tell({ type: 'folded', itemId: name('f'), reason: 'person' }, { type: 'turn-over', turnId, how: 'done' }); },
    'compacting, then lost'(turnId) { ours(turnId, null); lost(); foldsThere(); },
    'in another window'() { const text = name('there '); wanted.push(`> ${text}`); begins(text); saysThere(); endsThere(); },
  };
  const adapter = {
    ...scriptedAdapter(), id: 'service', label: 'Service', abilities: { ...scriptedAdapter().abilities, goesOnAlone: true },
    outsideChat: async () => ({ agentSession: 's', folder: '/', title: null, named: false, file: '', size: file.length + 1, createdAt: 1, changedAt: 1 }),
    outsidePage: async () => ({ events: pageOf(), from: 0 }),
  } satisfies Adapter;
  const goesOn = goesOnIn({
    store, adapters: new Map([['service', adapter]]), environment: {}, language: () => 'en', now: () => now,
    rowsOf: (_, events) => folding((scratch, fold) => { fold(events); return scratch.olderRows('c', Number.MAX_SAFE_INTEGER, 100_000).items; }),
  });
  const works = () => { if (atWork) { saysThere(); foldsThere(); saysThere(); } };
  return (async () => {
    // It was looked at before the first cut, as every chat is.
    await ways.done!('t0');
    await goesOn.look('c');
    for (const [index, step] of steps.entries()) {
      now += pace;
      const needsIt = !['stopped while opening', 'another agent'].includes(step);
      if (needsIt && atWork && !step.endsWith('in another window')) refused(`r${index}`);
      if (needsIt && atWork) { works(); endsThere(); now += pace; }
      // Before a message goes the file is looked at.
      if (needsIt) await goesOn.look('c');
      await ways[step]!(`t${index + 1}`);
      if (look) await goesOn.look('c');
      works();
      if (look) await goesOn.look('c');
    }
    works();
    endsThere();
    now += pace;
    await goesOn.look('c');
    await goesOn.look('c');
    const shown = store.olderRows('c', Number.MAX_SAFE_INTEGER, 100_000).items.flatMap((row) =>
      row.kind === 'words' ? [`${row.body.who === 'person' ? '> ' : ''}${row.body.text}`] : row.kind === 'folded' ? ['folded'] : []);
    const { readTo } = store.outside.get('service', 's')!;
    store.close();
    return { shown: shown.sort(), wanted: wanted.sort(), isRead: readTo === file.length + 1 };
  })();
}
const everyWay = ['done', 'lost', 'gone', 'stopped', 'picture', 'steered, then lost', 'stopped while opening', 'another agent', 'compacted', 'compacting, then lost', 'in another window',
  'stopped, then the same at once', 'stopped, then more words at once', 'stopped, then fewer words at once', 'lost, then the same refused and lost', 'another agent, the same in another window',
  'stopped, then /retry at once, and one more that is lost'];

test('whatever a service writes after a cut stands in the chat once and is never read past, however the person leaves and comes back', async (t) => {
  const roll = isDeep ? dice(t) : () => 1;
  const pairs = everyWay.flatMap((a) => everyWay.map((b) => [a, b]));
  // Deep: some of three too. EVERY=1: all of them, 19,652, six minutes and more.
  const threes = pairs.flatMap((pair) => everyWay.map((c) => [...pair, c])).filter(() => process.env.EVERY || roll(60) === 0);
  const over = (these: string[], those: string[]) => those.reduce((rest, one) => (rest.includes(one) ? rest.toSpliced(rest.indexOf(one), 1) : rest), these);
  const wrong: string[] = [];
  const ways = ([700, 20_000] as const).flatMap((pace) => [true, false].map((look) => [pace, look] as const));
  // Every other run takes one way for each pair, in turn: so each of them comes first and second in all four.
  for (const [n, steps] of [...pairs, ...threes].entries()) for (const [pace, look] of isDeep || process.env.EVERY ? ways : [ways[n % 4]!]) {
    const { shown, wanted, isRead } = await history(steps, pace, look);
    if (isRead && isDeepStrictEqual(shown, wanted)) continue;
    wrong.push(`${steps.join(' | ')} (${pace} ms${look ? ', looked at' : ''}): lost ${JSON.stringify(over(wanted, shown))}, too many ${JSON.stringify(over(shown, wanted))}${isRead ? '' : ', not read to its end'}`);
  }
  assert.equal(wrong.length, 0, `${wrong.length} are wrong\n${wrong.slice(0, 12).join('\n')}`);
});

test('an order the agent writes down as what it stands for is the turn of ours, and what somebody else wrote in that time is not', async (t) => {
  const answers: Script = {
    '/retry': [{ type: 'turn-began', turnId: 'r-{n}' }, { step: 'person' }, { type: 'words', itemId: 'w-{n}', who: 'agent', full: 'A better answer' }, { type: 'turn-over', turnId: 'r-{n}', how: 'done' }],
    '/undo': [{ type: 'turn-began', turnId: 'u-{n}' }, { step: 'person' }, { type: 'words', itemId: 'w-{n}', who: 'agent', full: 'Undid 1 turn' }, { type: 'turn-over', turnId: 'u-{n}', how: 'done' }],
  };
  const world = await madeUp(t, answers);
  const { w } = world;
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  world.turns = [{ id: 'f1', words: 'one', at: w.of(chatId, 'turn')[0]!.at, answer: 'one' }];
  await w.core.bring(chatId);
  await w.send(chatId, '/retry');
  await w.turns(chatId, 2);
  world.turns.push({ id: 'f2', words: 'what was asked before', at: w.of(chatId, 'turn')[1]!.at, answer: 'A better answer' });
  world.size = 20;
  await w.core.bring(chatId);
  assert.deepEqual([w.said(chatId).slice(-2), notes(w, chatId)], [['> /retry', 'A better answer'], []]);

  await w.send(chatId, '/undo');
  await w.turns(chatId, 3);
  world.turns.push({ id: 'f3', words: 'from the other window', at: w.of(chatId, 'turn')[2]!.at, answer: 'Something else' });
  world.size = 30;
  await w.core.bring(chatId);
  assert.deepEqual(w.said(chatId).slice(-3), ['Undid 1 turn', '> from the other window', 'Something else']);
});

test('a turn nobody asked for, right behind one that was cut, does not hold the reading back', async (t) => {
  const { w, world, chatId, began, readTo } = await cutIn(t, true);
  world.turns.push({ id: 'f2', words: 'cut', at: began, answer: 'I look' }, { id: 'f3', words: '', at: began + 1_000, answer: null });
  world.size = 30;
  await w.core.bring(chatId);
  assert.equal(readTo(), 30);
});

test('Claude, whose turn was cut and whose context the person then compacts here: nothing of it is called news', async (t) => {
  const w = await openWorld(t, {}, { environment: () => environment, outsideOf: [claude] });
  const chatId = await w.begin('say: One', { adapter: 'claude' });
  await w.turns(chatId, 1);
  await w.core.bring(chatId);
  await w.send(chatId, 'hang');
  await until('it speaks', () => w.said(chatId).includes('hanging '));
  signal(await w.pidOf(chatId), 'SIGKILL');
  await w.turns(chatId, 2);
  assert.deepEqual(w.of(chatId, 'turn').map(({ body }) => body.how), ['done', 'lost']);
  await w.act({ type: 'fold', chatId });
  await until('it is compacted', () => w.of(chatId, 'folded').length > 0 && !w.chat(chatId).turnId);
  const before = w.rows(chatId).length;
  await w.core.bring(chatId);
  assert.deepEqual([w.rows(chatId).length, notes(w, chatId), w.chat(chatId).runStale], [before, [], false]);
});

test('an agent whose own service goes on with a turn after our process was killed: the message waits, then its answer is brought in once', async (t) => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'cindertrack-hermes-'));
  t.after(() => fs.rmSync(bin, { recursive: true, force: true, maxRetries: 5 }));
  const program = path.join(import.meta.dirname, '../../../adapters/acp/tests/stand-in-hermes.ts');
  fs.writeFileSync(path.join(bin, 'hermes'), `#!/bin/sh\nexec "${process.execPath}" "${program}" hermes "$@"\n`, { mode: 0o755 });
  const its = { STAND_IN_HOME: bin, HOME: bin, HERMES_HOME: path.join(bin, '.hermes') };
  // The past is read with the core's own environment.
  process.env.HERMES_HOME = its.HERMES_HOME;
  t.after(() => void delete process.env.HERMES_HOME);
  const store = storeIn(its.HERMES_HOME);
  t.after(() => store.db.close());
  const w = await openWorld(t, {}, { environment: () => ({ PATH: `${bin}${path.delimiter}${process.env.PATH}`, ...its }), outsideOf: [acpAdapter(hermes)] });
  const chatId = await w.begin('talk', { adapter: 'hermes' });
  await w.turns(chatId, 1);
  await w.send(chatId, 'hang');
  await until('it is at work', () => w.of(chatId, 'act').length > 0);
  signal(await w.pidOf(chatId), 'SIGKILL');
  await w.turns(chatId, 2);
  assert.deepEqual(w.of(chatId, 'turn').map(({ body }) => body.how), ['done', 'lost']);
  const { agentSession } = w.chat(chatId);

  await w.send(chatId, 'talk again');
  await until('it is held', () => w.line(chatId).queueHeld);
  assert.match(notes(w, chatId).at(-1)!, /at work/);
  assert.equal(w.said(chatId).filter((words) => words === '> talk again').length, 0, 'it was not sent');

  store.message(agentSession!, 'assistant', 'It is done.', { timestamp: Date.now() / 1000 });
  store.db.exec("UPDATE session_admissions SET status = 'terminal'");
  await Promise.all([w.core.bring(chatId), w.core.bring(chatId)]);
  assert.deepEqual(w.said(chatId).slice(-2), ['> hang', 'It is done.']);
  await w.act({ type: 'queue-go-on', chatId });
  await until('the next one is answered', () => w.said(chatId).at(-1)?.startsWith('Crêpes') && !w.chat(chatId).turnId && !w.store.outbox.awaitsTurn(chatId));
  await w.core.bring(chatId);
  assert.deepEqual(w.said(chatId).slice(2, 5), ['> hang', 'It is done.', '> talk again']);
  assert.equal(w.said(chatId).filter((words) => words === 'It is done.').length, 1);
  assert.equal(w.chat(chatId).agentSession, agentSession);
});

test('what was written there in the very time of a turn of ours is said once, and neither is taken for the other', async (t) => {
  const world = await madeUp(t);
  const { w } = world;
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  const { at } = w.of(chatId, 'turn')[0]!;
  world.turns = [{ id: 'f1', words: 'one', at, answer: 'one' }];
  world.apart = [{ at, text: 'written over there' }];
  world.size = 20;
  await w.core.bring(chatId);
  await w.core.bring(chatId);
  assert.deepEqual([w.said(chatId), notes(w, chatId).length], [['> one', 'one'], 1]);
  assert.match(notes(w, chatId)[0]!, /written over there/);
});
