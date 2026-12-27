// A chat of ours that goes on in the agent's own program and comes back. With the real `claude` and `pi`, on a stand-in for their providers.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { promisify } from 'node:util';

import { claude } from '../../../adapters/claude/index.ts';
import { openWorld as openClaude } from '../../../adapters/claude/tests/world.ts';
import type { Adapter, OutsideEvent } from '../../../adapters/contract.ts';
import { pi } from '../../../adapters/pi/index.ts';
import { noPi, withoutKeys } from '../../../adapters/pi/tests/help.ts';
import { standIn as openPi } from '../../../adapters/pi/tests/stand-in.ts';
import { scriptedAdapter } from '../../../adapters/testkit/scripted.ts';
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

/** A world whose scripted agent keeps a file, of which the test decides what it tells. */
async function madeUp(t: TestContext) {
  const world = {} as { w: World; turns: { id: string; words: string; at: number; answer: string | null }[]; apart: { at: number; text: string }[]; size: number };
  Object.assign(world, { turns: [], apart: [], size: 1 });
  const found = (agentSession: string) => ({ agentSession, folder: '/', title: null, named: false, file: path.join(world.w.root, 'file'), size: world.size, createdAt: 1, changedAt: 1 });
  const adapter: Adapter = {
    ...scriptedAdapter(),
    async *outsideChats() {},
    outsideChat: async (session) => found(session),
    async outsidePage() {
      const events = world.turns.flatMap(({ id, words, at, answer }, place): OutsideEvent[] => [
        { at, place: place * 10, event: { type: 'turn-began', turnId: id } }, { at, place: place * 10, event: { type: 'words', itemId: `${id}-asked`, who: 'person', full: words } },
        ...(answer === null ? [] : [{ at: at + 1, place: place * 10 + 1, event: { type: 'words', itemId: `${id}-said`, who: 'agent', full: answer } }, { at: at + 1, place: place * 10 + 1, event: { type: 'turn-over', turnId: id, how: 'done' } }] as OutsideEvent[]),
      ]);
      return { events, from: 0, apart: world.apart.map((one) => ({ ...one, place: 1_000 })) };
    },
  };
  world.w = await openWorld(t, {}, { outsideOf: [adapter] });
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
