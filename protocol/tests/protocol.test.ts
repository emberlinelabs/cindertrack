import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

import { FromRunnerSchema, StartInputSchema, ToRunnerSchema } from '../commands.ts';
import { AgentEventSchema, readAct } from '../events.ts';
import { isBranchName } from '../git.ts';
import { WaySchema } from '../goals.ts';
import { ItemSchema } from '../items.ts';
import { ActionSchema, ClientFrameSchema, ServerFrameSchema } from '../wire.ts';

const options = { model: null, effort: null, permission: 'ask', fast: false };
const message = { id: 'm1', text: 'hello', files: [] };

test('every kind of event is read back as it was', () => {
  const events = [
    { type: 'turn-began', turnId: 't1' },
    { type: 'turn-over', turnId: 't1', how: 'failed', error: { code: 'signed-out', text: 'Sign in again' } },
    { type: 'words', itemId: 'w1', who: 'agent', add: 'Hello ' },
    { type: 'thought', itemId: 'h1', full: 'Hmm' },
    { type: 'act', itemId: 'a1', act: { kind: 'run', command: 'ls' }, state: 'ok', output: { text: 'a', exitCode: 0 }, parent: 'a0' },
    { type: 'ask', askId: 'q1', ask: { kind: 'permission', act: { kind: 'run', command: 'rm x' }, fields: [{ name: 'cwd', value: '/w' }], choices: [{ id: 'yes', allows: true, lasts: 'once' }] } },
    { type: 'ask-over', askId: 'q1', answer: { kind: 'choice', choiceId: 'yes' } },
    { type: 'background', items: [] },
    { type: 'used', input: 1, cacheRead: 2, cacheWritten: 3, output: 4 },
    { type: 'limits', limits: [{ id: 'week', share: 0.4, resetsAt: null, blocked: false }] },
    { type: 'native-goal', text: null },
    { type: 'identity', agentSession: 's1' },
    { type: 'folded', itemId: 'f1', reason: 'full' },
    { type: 'said', itemId: 's1', level: 'warning', text: 'x' },
  ];
  for (const event of events) assert.deepEqual(AgentEventSchema.parse(event), event);
});

test('a wrong type is refused, a field nobody knows is left out', () => {
  assert.equal(AgentEventSchema.safeParse({ type: 'turn-start', turnId: 't1' }).success, false);
  assert.deepEqual(AgentEventSchema.parse({ type: 'identity', agentSession: 's1', later: 1 }), { type: 'identity', agentSession: 's1' });
});

test('an act of a kind nobody knows becomes other, with its name and everything in it', () => {
  const act = { kind: 'teleport', to: 'Zoë' };
  assert.deepEqual(readAct(act), { kind: 'other', name: 'teleport', input: act });
  assert.deepEqual(readAct(null), { kind: 'other', name: 'unknown', input: null });
  assert.deepEqual(readAct({ kind: 'read', path: 'a.ts' }), { kind: 'read', path: 'a.ts' });
});

test('rows, frames between core and runner, and frames between client and core', () => {
  const place = { itemId: 'i1', firstSeq: 1, lastSeq: 2, at: 0, turnId: null, parent: null };
  assert.ok(ItemSchema.safeParse({ ...place, kind: 'words', body: { who: 'person', text: '', files: [] } }).success);
  assert.equal(ItemSchema.safeParse({ ...place, kind: 'words', body: { reason: 'full' } }).success, false);
  assert.ok(ToRunnerSchema.safeParse({ type: 'do', id: 'c1', command: { type: 'send', message } }).success);
  assert.ok(FromRunnerSchema.safeParse({ type: 'event', numbered: { seq: 1, at: 0, event: { type: 'background', items: [] } } }).success);
  assert.equal(FromRunnerSchema.safeParse({ type: 'event', numbered: { seq: 0, at: 0, event: { type: 'background', items: [] } } }).success, false);
  assert.ok(ClientFrameSchema.safeParse({ type: 'watch', chatId: 'c', after: { epoch: 0, seq: 5 } }).success);
  assert.ok(ServerFrameSchema.safeParse({ type: 'grow', chatId: 'c', itemId: 'i', at: 3, add: 'x', cursor: { epoch: 0, seq: 6 } }).success);
  assert.ok(ServerFrameSchema.safeParse({ type: 'surface', surfaceId: 's', whole: true, version: 1, body: { kind: 'page', address: '/x', height: 300 }, set: { '/a': null } }).success);
  assert.ok(ActionSchema.safeParse({ type: 'change', chatId: 'c', options: { effort: 'high' } }).success);
  assert.equal(ActionSchema.safeParse({ type: 'change', chatId: 'c', options: { permission: 'god' } }).success, false);
});

test('what starts a runner, and the way of working', () => {
  assert.ok(StartInputSchema.safeParse({ chatId: 'c', adapter: 'x', folder: '/w', options, resume: null, skills: [], helpers: false, tools: null, preface: null, moreFolders: [], environment: {} }).success);
  const way = {
    level: 'saver', workflow: null, wants: ['tests'], readFrom: { lines: 200, files: 5 }, skills: { lean: true, 'try-it': false, 'read-again': false, land: true, explain: false },
    delegation: { how: 'off', providers: [], atOnce: 3 }, goals: true, surfaces: true, holds: true, goOnAfter: null, climbs: false, caps: { goal: 0.01, chat: 0.03 }, landing: { how: 'commit', into: null, after: null }, tests: null,
  };
  assert.deepEqual(WaySchema.parse(way), way);
  assert.equal(WaySchema.safeParse({ ...way, delegation: { ...way.delegation, atOnce: 0 } }).success, false);
});

test('a name Git would refuse for a branch is none, by the rules of Git itself', () => {
  for (const name of ['main', 'feat/one', 'a.b', 'café-1', 'a@b', 'HEAD~1', '..//bad branch??', '-x', '/a', 'a/', 'a//b', 'a..b', '.a', 'a/.b', 'a.lock', 'a.lock/b', 'a.', 'a b', 'a~1', 'a^', 'a:b', 'a*', 'a[', 'a\\b', '@{1}', '@', '']) {
    const { status } = spawnSync('git', ['check-ref-format', `refs/heads/${name}`]);
    assert.equal(isBranchName(name), status === 0 && !name.startsWith('-') && name !== '@', name);
  }
});
