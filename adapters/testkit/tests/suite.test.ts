import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { test } from 'node:test';

import type { AgentEvent } from '../../../protocol/events.ts';
import { adapterOf } from '../../index.ts';
import { scriptedAdapter } from '../scripted.ts';
import { adapterSuite, faultsOf, wordsOf } from '../suite.ts';
import { model, situations } from './model.ts';

adapterSuite('scripted', () => scriptedAdapter(model), situations);

/** The careless adapter, and the test of the suite that has to catch it. */
const caught: Record<string, string> = {
  'turn ends twice': 'a turn begins and ends once, its words come once and whole',
  'turn never ends': 'a turn begins and ends once, its words come once and whole',
  'words come twice': 'a turn begins and ends once, its words come once and whole',
  'letters cut': 'a turn begins and ends once, its words come once and whole',
  'words of its own': 'a turn begins and ends once, its words come once and whole',
  'ids used again': 'a second turn is a new one and leaves the first as it is',
  'ids of the last run': 'a chat goes on after its process is gone',
  'nameless person': 'a turn begins and ends once, its words come once and whole',
  'act left open': 'an act ends before its turn does',
  'stop not heard': 'stop ends the turn as stopped, and the next message is answered',
  'stop kept for later': 'stop does nothing when nothing runs, also not to the next turn',
  'taken back in words only': 'a message taken back is never answered, one that was read cannot be taken back',
  'cuts nothing and says nothing': 'a chat goes on after its process is gone',
  'process left': 'close in a turn ends it as stopped and leaves no process',
  'question forgotten': 'a question waits for its answer, and the turn goes on with it',
  'late answer taken': 'an answer to a question that is gone is refused and changes nothing',
  'any folder': 'a folder that is not there is refused, with a reason and without a process',
  'unknown tool dropped': 'a tool nobody knows is an act of kind other, with its name',
};

test('the suite catches careless adapters', { timeout: 120_000 }, async () => {
  const only = Object.entries(caught).map(([name, title]) => `--test-name-pattern=/^${name}: ${title}$/`);
  const child = spawn(process.execPath, ['--test', '--test-reporter=tap', ...only, path.join(import.meta.dirname, 'careless.ts')], {
    // Without NODE_TEST_CONTEXT the child would take itself for a part of this run.
    env: { ...process.env, NODE_TEST_CONTEXT: undefined, CARELESS: Object.keys(caught).join(',') },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let said = '';
  child.stdout.setEncoding('utf8').on('data', (text) => (said += text));
  await once(child, 'close');
  const failed = new Set([...said.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map((match) => match[1]));
  for (const [name, title] of Object.entries(caught)) assert.ok(failed.has(`${name}: ${title}`), `"${name}" passed: ${title}`);
});

test('faultsOf: what runs in the background may go on after its turn, and ends once', () => {
  const act = (state: 'running' | 'ok'): AgentEvent => ({ type: 'act', itemId: 'a1', act: { kind: 'run', command: 'x' }, state });
  const item = { id: 'b1', kind: 'command' as const, title: 'x', since: 1, canStop: true, itemId: 'a1' };
  const began: AgentEvent[] = [{ type: 'turn-began', turnId: 't1' }, act('running')];
  const over: AgentEvent = { type: 'turn-over', turnId: 't1', how: 'done' };
  assert.deepEqual(faultsOf([...began, { type: 'background', items: [item] }, over, act('ok'), { type: 'background', items: [] }], true), []);
  assert.deepEqual(faultsOf([...began, over]), ['act a1 is still running after turn t1']);
  assert.deepEqual(faultsOf([...began, { type: 'background', items: [item] }, over], true), ['something is still in the background at the end', 'act a1 is still running at the end']);
  assert.deepEqual(faultsOf(began, true), ['act a1 is still running at the end', 'turn t1 never ended']);
});

test('faultsOf: a goal says how it stands, and none needs no word', () => {
  assert.deepEqual(faultsOf([{ type: 'native-goal', text: 'Win', state: 'on' }]), ['a goal does not say how it stands']);
  assert.deepEqual(faultsOf([{ type: 'native-goal', text: 'Win', stands: 'unknown' }, { type: 'native-goal', text: null }]), []);
});

test('wordsOf reads pieces and wholes as one text, without those of helpers', () => {
  const words = (itemId: string, more: object): AgentEvent => ({ type: 'words', itemId, who: 'agent', ...more });
  assert.equal(wordsOf([words('a', { add: 'caf' }), words('b', { full: '!' }), words('a', { add: 'é' }), words('c', { full: 'x', parent: 'p' })]), 'café!');
  assert.equal(wordsOf([words('a', { add: 'caf' }), words('a', { full: 'café' })]), 'café');
});

test('adapterOf: the scripted one only when tests ask for it, and never one nobody knows', async () => {
  assert.equal(process.env.CINDERTRACK_TEST_ADAPTERS, undefined);
  await assert.rejects(adapterOf('scripted'), /no agent "scripted"/);
  process.env.CINDERTRACK_TEST_ADAPTERS = '1';
  try {
    assert.equal((await adapterOf('scripted')).id, 'scripted');
    await assert.rejects(adapterOf('toString'), /no agent "toString"/);
  } finally {
    delete process.env.CINDERTRACK_TEST_ADAPTERS;
  }
});
