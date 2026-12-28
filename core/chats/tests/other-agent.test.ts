import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import type { AgentEvent, FileChange } from '../../../protocol/events.ts';
import { began, freshStore, options, over, rows, says, tell } from '../../store/tests/help.ts';
import { cameWith, putInPlace, toldOf } from '../other-agent.ts';

const asks = (itemId: string, full: string, ...paths: string[]): AgentEvent => ({ type: 'words', itemId, who: 'person', full, files: paths.map((path) => ({ name: 'x', mime: 'image/png', path, bytes: 1 })) });
const changes = (itemId: string, state: 'ok' | 'failed', ...files: (Partial<FileChange> & { path: string })[]): AgentEvent => ({ type: 'act', itemId, state, act: { kind: 'change', files: files.map((file) => ({ how: 'edit', ...file })) } });

/** What the next agent is told after these events. */
function toldAfter(t: TestContext, ...events: AgentEvent[]): string {
  const store = freshStore(t);
  tell(store, began(), ...events, over());
  putInPlace(store, store.chats.get('c')!, { adapter: 'other', options }, rows(store).at(-1)!.itemId);
  return toldOf(store, 'c', null)!;
}

test('of a long chat another agent still hears what the person asked for first, and the latest of the rest', (t) => {
  const told = toldAfter(t, asks('p', 'Never touch the billing folder'), says('a', `${'x'.repeat(150_000)} the end`));
  assert.match(told, /The person:\nNever touch the billing folder\n\n…x+ the end$/);
  assert.ok(told.length < 101_000);
});

test('a first message that is very long itself is cut, and one that is among the latest is not told twice', (t) => {
  const long = toldAfter(t, asks('p', `Begin ${'y'.repeat(150_000)} end`));
  assert.match(long, /The person:\nBegin y+…\n\n…y+ end$/);
  assert.ok(long.length < 111_000);
  const late = toldAfter(t, says('a', 'z'.repeat(150_000)), asks('p', 'Only now a word'));
  assert.equal(late.split('Only now a word').length, 2);
  const barely = toldAfter(t, asks('p', `Begin ${'y'.repeat(104_000)} end`));
  assert.equal(barely.split('y').length - 1, 104_000 + 'you go on in its place. Files may have changed since: read them before you rely on this'.split('y').length - 1);
});

test('a short first message stays, though a later one begins with the same words', (t) => {
  const told = toldAfter(t, asks('p', 'Fix'), says('a', 'x'.repeat(120_000)), asks('q', 'Fix the other thing too'));
  assert.match(told, /The person:\nFix\n\n…x+\n\nThe person:\nFix the other thing too$/);
});

test('it hears which files went with a message, also with one without words', (t) => {
  const told = toldAfter(t, asks('p', 'Like this', '/files/a.png'), says('a', 'Yes'), asks('q', '', '/files/b.png'));
  assert.match(told, /The person:\nLike this\nFiles that go with this message:\n- \/files\/a\.png\n\nThe agent:\nYes\n\nThe person:\nFiles that go with this message:\n- \/files\/b\.png/);
});

test('it hears once of each file that was changed, not of what failed', (t) => {
  const told = toldAfter(t, asks('p', 'Go'), changes('1', 'ok', { path: 'a.ts' }, { path: 'c.ts', how: 'move', from: 'b.ts' }), changes('2', 'failed', { path: 'no.ts' }), changes('3', 'ok', { path: 'a.ts' }, { path: 'd.ts', how: 'delete' }));
  assert.match(told, /Files that were changed:\n- \/w\/c\.ts \(move, before: \/w\/b\.ts\)\n- \/w\/a\.ts\n- \/w\/d\.ts \(delete\)$/);
  assert.doesNotMatch(told, /no\.ts/);
  const moved = toldAfter(t, asks('p', 'Go'), changes('1', 'ok', { path: 'a.ts' }), changes('2', 'ok', { path: 'b.ts', how: 'move', from: 'a.ts' }));
  assert.match(moved, /Files that were changed:\n- \/w\/b\.ts \(move, before: \/w\/a\.ts\)$/, 'under its old name it is not there any more');
});

test('of very many changed files the latest are named, and how many more there are', (t) => {
  const told = toldAfter(t, asks('p', 'Go'), changes('1', 'ok', ...Array.from({ length: 250 }, (_, count) => ({ path: `f${count}.ts` }))));
  assert.match(told, /Files that were changed, the last 200 of 250:\n- \/w\/f50\.ts\n[^]*- \/w\/f249\.ts$/);
});

test('an agent that comes back hears the same of what it missed, and nothing of what it knows', (t) => {
  const store = freshStore(t);
  tell(store, { type: 'identity', agentSession: 's', model: 'm' }, began(), asks('p', 'Known'), changes('1', 'ok', { path: 'known.ts' }), over());
  const go = (adapter: string, itemId: string) => {
    store.say('c', { itemId, level: 'info', text: 'came' }, 1);
    return putInPlace(store, store.chats.get('c')!, { adapter, options }, itemId);
  };
  go('other', 'came-1');
  tell(store, began('t2'), asks('q', 'Missed', '/files/m.png'), changes('2', 'ok', { path: 'missed.ts' }), over('t2'));
  assert.equal(go('scripted', 'came-2'), true);
  const told = toldOf(store, 'c', { agentSession: 's', asNew: false })!;
  assert.match(told, /Missed\nFiles that go with this message:\n- \/files\/m\.png\n\nFiles that were changed:\n- \/w\/missed\.ts$/);
  assert.doesNotMatch(told, /known/i);
  const again = () => toldOf(store, 'c', { agentSession: 's', asNew: false });
  tell(store, began('t3'), asks('h', '/hey'), over('t3'));
  assert.equal(again(), told, 'a command that its model never heard of');
  tell(store, began('t4'), asks('r', 'Go on'), says('b', 'Yes'), over('t4'));
  assert.equal(again(), undefined);
});

test('an agent that was new and left without an answer begins anew when it comes back, so that it hears of all of it', (t) => {
  const store = freshStore(t);
  tell(store, began(), asks('p', 'First'), says('a', 'Yes'), over());
  const go = (adapter: string, itemId: string) => {
    store.say('c', { itemId, level: 'info', text: 'came' }, 1);
    return putInPlace(store, store.chats.get('c')!, { adapter, options }, itemId);
  };
  go('other', 'came-1');
  tell(store, { type: 'identity', agentSession: 'theirs', model: 'm' }, began('t2'), asks('q', 'Stopped'), { type: 'turn-over', turnId: 't2', how: 'stopped' });
  go('scripted', 'came-2');
  assert.equal(go('other', 'came-3'), false);
  assert.equal(store.chats.get('c')!.agentSession, null);
  assert.match(toldOf(store, 'c', null)!, /First[^]*Stopped/);
});

test('a chat that came with several sessions keeps the last one, though its last part has no answer yet', (t) => {
  const store = freshStore(t);
  tell(store, { type: 'identity', agentSession: 's', model: 'm' }, began(), asks('p', 'Known'), says('a', 'Yes'), over());
  store.say('c', { itemId: 'part', level: 'info', text: 'came' }, 1);
  cameWith(store, 'c', 'part');
  assert.equal(toldOf(store, 'c', { agentSession: 's', asNew: false }), undefined);
  tell(store, began('t2'), asks('q', 'Stopped'), { type: 'turn-over', turnId: 't2', how: 'stopped' });
  const go = (adapter: string, itemId: string) => {
    store.say('c', { itemId, level: 'info', text: 'came' }, 1);
    return putInPlace(store, store.chats.get('c')!, { adapter, options }, itemId);
  };
  go('other', 'gone');
  tell(store, began('o'), asks('r', 'Theirs'), says('b', 'Done'), over('o'));
  assert.equal(go('scripted', 'back'), true);
  assert.equal(store.chats.get('c')!.agentSession, 's');
  const told = toldOf(store, 'c', { agentSession: 's', asNew: false })!;
  assert.match(told, /Stopped[^]*Theirs/);
  assert.doesNotMatch(told, /Known/);
});

test('an agent that came back and left again without a word still hears what was said the first time it was away', (t) => {
  const store = freshStore(t);
  tell(store, { type: 'identity', agentSession: 's', model: 'm' }, began(), asks('p', 'Known'), says('a', 'Yes'), over());
  const go = (adapter: string, itemId: string) => {
    store.say('c', { itemId, level: 'info', text: 'came' }, 1);
    putInPlace(store, store.chats.get('c')!, { adapter, options }, itemId);
  };
  for (const count of [1, 2]) {
    go('other', `gone-${count}`);
    tell(store, began(`o${count}`), asks(`q${count}`, `Round ${count}`), says(`b${count}`, 'Done'), over(`o${count}`));
    go('scripted', `back-${count}`);
  }
  const told = () => toldOf(store, 'c', { agentSession: 's', asNew: false });
  assert.match(told()!, /Round 1[^]*Round 2/);
  assert.doesNotMatch(told()!, /Known/);
  tell(store, began('t2'), asks('r', 'Go on'), says('c', 'Yes'), over('t2'));
  go('other', 'gone-3');
  tell(store, began('o3'), asks('q3', 'Round 3'), over('o3'));
  go('scripted', 'back-3');
  assert.match(told()!, /meanwhile:\n\nThe person:\nRound 3$/, 'what it has answered to is not told again');
});
