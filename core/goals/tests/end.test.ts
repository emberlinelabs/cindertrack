// The person says in the chat that they are content, or presses: the goal ends without a landing.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import type { Outgoing } from '../../../protocol/commands.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { sh } from '../../git/tests/repositories.ts';
import { Refused } from '../states.ts';
import { world } from './help.ts';

/** A goal that is ready; `writes`: somebody writes in its chat now. */
async function ready(t: TestContext, more: Parameters<typeof world>[1] = {}) {
  const w = world(t, more);
  const { id } = await w.open();
  await w.goals.prove(id, { kind: 'tests', command: 'true' }, 'maker');
  const writes = (from?: 'app') => {
    const at = (w.clock.now += 10);
    const { runnerSeq } = w.store.chats.get('maker')!;
    if (runnerSeq === 0) w.store.beginRun('maker', 'talk');
    const message: Outgoing = { id: `said ${at}`, text: 'Good, end it', files: [], ...(from && { from }) };
    w.store.outbox.add('maker', message, at);
    const event: AgentEvent = { type: 'words', itemId: message.id, who: 'person', full: message.text };
    w.store.foldEvents('maker', 0, [{ seq: runnerSeq + 1, at, event }]);
  };
  const becomes = async () => assert.deepEqual(await w.goals.ready(id, 'maker'), { ok: true });
  const state = () => w.row(id).state;
  return { ...w, id, writes, becomes, state };
}

test('the person agreed after all was shown and nothing is left: it is over, and the chat says so', async (t) => {
  const w = await ready(t);
  await w.becomes();
  w.writes();
  assert.deepEqual(await w.goals.end(w.id, 'maker'), { ok: true });
  assert.equal(w.state(), 'done');
  assert.deepEqual(w.said, ['maker info: The goal is over: you agreed to it here.']);
});

test('a word from before it was called ready counts, when all was shown by then', async (t) => {
  const w = await ready(t);
  w.writes();
  await w.becomes();
  assert.deepEqual(await w.goals.end(w.id, 'maker'), { ok: true });
});

test('without a word of the person it stays ready: none at all, one from before the last proof, or one of the app', async (t) => {
  const w = await ready(t);
  await w.becomes();
  assert.deepEqual(await w.goals.end(w.id, 'maker'), { ok: false, why: 'word' });
  w.writes('app');
  assert.deepEqual(await w.goals.end(w.id, 'maker'), { ok: false, why: 'word' });
  const early = await ready(t);
  early.writes();
  early.clock.now += 100;
  await early.goals.prove(early.id, { kind: 'tests', command: 'true' }, 'maker');
  await early.becomes();
  assert.deepEqual(await early.goals.end(early.id, 'maker'), { ok: false, why: 'word' });
  assert.deepEqual([w.state(), early.state(), w.said], ['ready', 'ready', []]);
});

test('what is not merged is named once, then its agent decides, and no file is touched', async (t) => {
  const w = await ready(t);
  w.makes('a.txt', 'two\n');
  await w.goals.prove(w.id, { kind: 'tests', command: 'true' }, 'maker');
  await w.becomes();
  w.writes();
  const branch = sh(w.folder, 'symbolic-ref', '--short', 'HEAD');
  const answer = await w.goals.end(w.id, 'maker');
  assert.ok(!answer.ok && answer.why === 'out');
  assert.deepEqual(answer.out.map(({ branch, files, lacks }) => ({ branch, files, lacks })), [{ branch, files: ['a.txt'], lacks: null }]);
  assert.equal(w.state(), 'ready');
  w.makes('a.txt', 'three\n');
  assert.deepEqual(await w.goals.end(w.id, 'maker'), { ok: false, why: 'missing', missing: ['tests'] }, 'what it did since is told too');
  assert.deepEqual(await w.goals.end(w.id, 'maker'), { ok: true });
  assert.deepEqual([w.state(), sh(w.folder, 'status', '--porcelain').trim()], ['done', 'M a.txt']);
  assert.deepEqual(w.store.stats.unnoted(), [], 'it counts as no landing');
});

test('files that changed since they were shown are told once', async (t) => {
  const w = await ready(t);
  await w.becomes();
  w.writes();
  w.makes('a.txt', 'three\n');
  assert.deepEqual(await w.goals.end(w.id, 'maker'), { ok: false, why: 'missing', missing: ['tests'] });
  assert.deepEqual(await w.goals.end(w.id, 'maker'), { ok: true });
});

test('without Git nobody can tell what is merged, which is told once', async (t) => {
  const w = await ready(t, { git: false });
  await w.becomes();
  w.writes();
  assert.deepEqual(await w.goals.end(w.id, 'maker'), { ok: false, why: 'blind' });
  assert.deepEqual(await w.goals.end(w.id, 'maker'), { ok: true });
});

test('the person ends it as it is, ready, asking or at work, with open files and without a word in the chat, and only once', async (t) => {
  const w = await ready(t);
  w.makes('a.txt', 'two\n');
  await w.goals.prove(w.id, { kind: 'tests', command: 'true' }, 'maker');
  await w.becomes();
  w.goals.endAsIs(w.id, []);
  assert.deepEqual([w.state(), sh(w.folder, 'status', '--porcelain').trim(), w.said], ['done', 'M a.txt', ['maker info: The goal is over: you ended it.']]);
  assert.throws(() => w.goals.endAsIs(w.id, []), (error: Refused) => error.code === 'goal-state');
  const asking = await ready(t);
  asking.goals.ask(asking.id, { text: 'Red?', options: ['Yes'] }, 'maker');
  asking.goals.endAsIs(asking.id, []);
  assert.equal(asking.state(), 'done');
  const working = await ready(t);
  working.goals.endAsIs(working.id, []);
  assert.equal(working.state(), 'done');
});

test('only its own agent can say it, and only once', async (t) => {
  const w = await ready(t);
  w.addChat('helper', 'free', 'maker');
  await w.becomes();
  w.writes();
  await assert.rejects(w.goals.end(w.id, 'helper'), (error: Refused) => error.code === 'goal-not-yours');
  // The person presses in the same moment.
  const both = await Promise.allSettled([w.goals.end(w.id, 'maker'), w.goals.end(w.id, 'maker')]);
  assert.deepEqual([both.map(({ status }) => status).sort(), w.state(), w.said.length], [['fulfilled', 'rejected'], 'done', 1]);
  assert.equal(both.flatMap((one) => (one.status === 'rejected' ? [(one.reason as Refused).code] : []))[0], 'goal-state');
});
