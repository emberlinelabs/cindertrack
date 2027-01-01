import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import type { Script, Step } from '../../../adapters/testkit/scripted.ts';
import { mostAttached, type AgentEvent, type Ask, type Attachment } from '../../../protocol/events.ts';
import { newId } from '../../../protocol/ids.ts';
import { endRunners, message, openWorld, options, until, type World } from './world.ts';

const began: AgentEvent = { type: 'turn-began', turnId: 't{n}' };
const over: AgentEvent = { type: 'turn-over', turnId: 't{n}', how: 'done' };
const person: Step = { step: 'person' };
const never: Step = { step: 'await', command: 'fold' };
const running: AgentEvent = { type: 'act', itemId: 'a{n}', act: { kind: 'run', command: 'x' }, state: 'running' };
const hangs: Script = { hang: [began, person, running, never] };

test('go back: the rows after the place are gone, and the agent is taken up as a branch that ends there', async (t) => {
  const w = await openWorld(t, {});
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  await w.send(chatId, 'two', 'second-words');
  await w.turns(chatId, 2);
  const { agentSession, epoch } = w.chat(chatId);
  const last = w.of(chatId, 'words')[1]!.itemId;
  const back = { type: 'go-back', chatId, itemId: 'second-words', files: false } as const;
  await w.act(back);
  assert.deepEqual([w.said(chatId), w.of(chatId, 'said').length, w.chat(chatId).epoch], [['> one', 'one'], 1, epoch + 1]);
  assert.match(w.of(chatId, 'said')[0]!.body.text, /remembers/);
  assert.deepEqual([w.runs(), w.chat(chatId).runOver], [[], true]);
  await w.act(back);
  assert.equal(w.chat(chatId).epoch, epoch + 1, 'the same press again');
  await w.restart();
  await w.send(chatId, 'other');
  await w.turns(chatId, 2);
  assert.deepEqual(w.startOf(chatId).resume, { agentSession, asNew: true, upTo: last });
  assert.deepEqual(w.said(chatId), ['> one', 'one', '> other', 'other']);
  assert.deepEqual([w.chat(chatId).resumeFrom, w.chat(chatId).agentSession === agentSession], [null, false], 'it has a session of its own now');
  await assert.rejects(w.act({ ...back, itemId: 'nothing' }), { code: 'no-row' });
});

test('go back to the first message: nothing is left to remember, so nothing is said of it', async (t) => {
  const w = await openWorld(t, {});
  const chatId = await w.begin('one', { message: message('one', 'first-words') });
  await w.turns(chatId, 1);
  await w.act({ type: 'go-back', chatId, itemId: 'first-words', files: false });
  assert.deepEqual([w.rows(chatId), w.chat(chatId).agentSession], [[], null]);
  await w.send(chatId, 'anew');
  await w.turns(chatId, 1);
  assert.equal(w.startOf(chatId).resume, null);
  assert.equal(w.startOf(chatId).told, undefined);
});

test('in a turn nobody goes back or branches; and with the files only where Git has kept them', async (t) => {
  const w = await openWorld(t, hangs);
  const chatId = await w.begin('hang', { message: message('hang', 'm1') });
  await until('the act', () => w.of(chatId, 'act').length === 1);
  await assert.rejects(w.act({ type: 'go-back', chatId, itemId: 'm1', files: false }), { code: 'busy' });
  await assert.rejects(w.act({ type: 'branch', chatId, itemId: null, newChatId: newId() }), { code: 'busy' });
  await w.act({ type: 'stop', chatId });
  await w.turns(chatId, 1);
  const back = { type: 'go-back', chatId, itemId: 'm1', files: true } as const;
  await assert.rejects(w.act(back), { code: 'see-first' });
  await assert.rejects(w.act({ ...back, agreed: { token: 'x' } }), { code: 'cannot' });
  assert.deepEqual(w.said(chatId), ['> hang'], 'then the chat stays as it is');
});

test('an agent that cannot cut its session there begins anew, with the words that stay', async (t) => {
  const w = await openWorld(t, {});
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  await w.send(chatId, 'two', 'm2');
  await w.turns(chatId, 2);
  const input = w.startOf(chatId);
  await w.act({ type: 'go-back', chatId, itemId: 'm2', files: false });
  // A runner of this chat that could not begin, as the core finds it.
  await w.restart(() => {
    const folder = path.join(w.home, 'run', newId());
    fs.mkdirSync(folder, { recursive: true });
    const ended = { why: 'could-not-open', at: 2, error: { code: 'cannot-cut', text: 'Not there' } };
    fs.writeFileSync(path.join(folder, 'start.json'), JSON.stringify({ token: 'x', input }));
    fs.writeFileSync(path.join(folder, 'state.json'), JSON.stringify({ pid: 2 ** 22 + 1, began: 1, last: 0, busy: false, ended }));
  });
  await until('it says so', () => w.of(chatId, 'said').length === 2);
  assert.match(w.of(chatId, 'said').at(-1)!.body.text, /cannot take this conversation up again/);
  await w.send(chatId, 'three');
  await until('the answer', () => w.said(chatId).at(-1) === 'three');
  const { resume, told } = w.startOf(chatId);
  assert.equal(resume, null);
  assert.match(told!, /do not remember it[^]*The person:\none\n\nYou:\none$/);
});

test('back to after a message that was stopped before a word of the agent: it goes on from its own last words, and that is said', async (t) => {
  const w = await openWorld(t, { mute: [began, person, never] });
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  const last = w.of(chatId, 'words')[1]!.itemId;
  await w.send(chatId, 'mute');
  await until('it is read', () => w.said(chatId).at(-1) === '> mute');
  await w.act({ type: 'stop', chatId });
  await w.turns(chatId, 2);
  await w.act({ type: 'queue-go-on', chatId });
  await w.send(chatId, 'two', 'm3');
  await w.turns(chatId, 3);
  const whole = newId();
  await w.act({ type: 'branch', chatId, itemId: 'm3', newChatId: whole });
  await w.act({ type: 'go-back', chatId, itemId: 'm3', files: false });
  for (const id of [chatId, whole]) {
    assert.deepEqual([w.said(id), w.chat(id).resumeFrom!.upTo], [['> one', 'one', '> mute'], last]);
    assert.match(w.of(id, 'said').at(-1)!.body.text, /but not your last message/);
  }
});

test('a branch from before the first answer remembers nothing of what came after', async (t) => {
  const w = await openWorld(t, { mute: [began, person, never] });
  const chatId = await w.begin('mute');
  await until('it is read', () => w.said(chatId).length === 1);
  await w.act({ type: 'stop', chatId });
  await w.turns(chatId, 1);
  await w.send(chatId, 'two', 'm2');
  await w.turns(chatId, 2);
  const branch = newId();
  await w.act({ type: 'branch', chatId, itemId: 'm2', newChatId: branch });
  assert.deepEqual([w.said(branch), w.chat(branch).resumeFrom, w.chat(branch).agentSession], [['> mute'], null, null]);
  assert.match(w.of(branch, 'said')[0]!.body.text, /begins anew/);
});

test('a branch is a chat of its own with the rows copied; the first one stays as it is', async (t) => {
  const w = await openWorld(t, {});
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  await w.send(chatId, 'two', 'm2');
  await w.turns(chatId, 2);
  const [whole, part] = [newId(), newId()];
  await w.act({ type: 'branch', chatId, itemId: null, newChatId: whole });
  await w.act({ type: 'branch', chatId, itemId: 'm2', newChatId: part });
  await w.act({ type: 'branch', chatId, itemId: 'm2', newChatId: part });
  assert.deepEqual([w.said(whole), w.said(part)], [['> one', 'one', '> two', 'two'], ['> one', 'one']]);
  assert.equal(w.runs().length, 1, 'no runner before there is something to say');
  const shared = w.of(chatId, 'words');
  assert.deepEqual([whole, part].map((id) => [w.line(id).title, w.line(id).cameFrom]), [
    ['Branch 1: one', { chatId, title: 'one', itemId: shared.at(-1)!.itemId }], ['Branch 2: one', { chatId, title: 'one', itemId: shared[1]!.itemId }],
  ]);
  const again = newId();
  await w.act({ type: 'branch', chatId: whole, itemId: null, newChatId: again });
  assert.deepEqual([w.line(again).title, w.line(again).cameFrom!.chatId, w.line(chatId).cameFrom], ['Branch 3: one', whole, undefined], 'not the branch of a branch by name');
  const { agentSession } = w.chat(chatId);
  for (const id of [whole, part]) await w.send(id, 'more');
  await Promise.all([w.turns(whole, 3), w.turns(part, 2)]);
  assert.deepEqual(w.startOf(whole).resume, { agentSession, asNew: true });
  assert.deepEqual(w.startOf(part).resume, { agentSession, asNew: true, upTo: w.of(chatId, 'words')[1]!.itemId });
  assert.deepEqual(w.startOf(part).moreFolders, [chatId, part].map((id) => path.join(w.home, 'files', id)));
  assert.deepEqual([w.said(chatId).length, w.said(part)], [4, ['> one', 'one', '> more', 'more']]);
  await assert.rejects(w.act({ type: 'branch', chatId, itemId: null, newChatId: '../../etc' }), { code: 'bad-id' });
});

test('of two drafts written without knowing of each other the newer stays in the box and the older is put aside, whichever comes first', async (t) => {
  const w = await openWorld(t, {});
  const chatId = await w.begin('one');
  const draft = (by: string, text: string, over: number | null, age = 0) => w.act({ type: 'draft', chatId, text, files: [], by, over, age });
  const box = () => w.line(chatId).draft;
  const aside = () => w.store.asides.list(w.chat(chatId).projectId).map(({ text }) => text).sort();
  await draft('laptop', 'of both', null);
  const both = box()!.at;
  // The laptop loses its line; meanwhile somebody writes on the phone.
  await draft('phone', 'from the phone', both);
  const older = () => draft('laptop', 'typed on the train', both, 60_000);
  await assert.rejects(older(), { code: 'older-draft' });
  await assert.rejects(older(), { code: 'older-draft' }, 'told once more, because the line broke');
  assert.deepEqual([box()!.text, aside()], ['from the phone', ['typed on the train']]);

  await draft('laptop', 'typed just now', both);
  assert.deepEqual([box()!.text, aside()], ['typed just now', ['from the phone', 'typed on the train']]);
  // What it goes on writing takes the place of its own, also before it heard when that was kept; so does what is written over the newest.
  await draft('laptop', 'typed just now, and more', both);
  await draft('phone', 'typed just now, and more yet', box()!.at);
  assert.deepEqual([box()!.text, aside().length], ['typed just now, and more yet', 2]);
  // Nothing is lost of a box that was emptied, or whose words the other goes on with.
  await assert.rejects(draft('laptop', '', both), { code: 'older-draft' });
  await assert.rejects(draft('laptop', 'typed just now', both, 60_000), { code: 'older-draft' });
  assert.deepEqual([box()!.text, aside().length], ['typed just now, and more yet', 2]);
  await w.act({ type: 'draft', chatId, text: 'of an old page', files: [] });
  assert.equal(box()!.text, 'of an old page');
});

test('of two devices that both had no line the one that wrote last has the box, also when its words come last', async (t) => {
  const w = await openWorld(t, {});
  const chatId = await w.begin('one');
  const draft = (by: string, text: string, age: number) => w.act({ type: 'draft', chatId, text, files: [], by, over: null, age });
  await draft('laptop', 'an hour ago', 3_600_000);
  await draft('phone', 'a minute ago', 60_000);
  assert.equal(w.line(chatId).draft!.text, 'a minute ago');
  await assert.rejects(draft('tablet', 'two minutes ago', 120_000), { code: 'older-draft' });
  assert.deepEqual(w.store.asides.list(w.chat(chatId).projectId).map(({ text }) => text).sort(), ['an hour ago', 'two minutes ago']);
});

test('two drafts of one moment are still two: what was written over the first does not take the second away', async (t) => {
  const w = await openWorld(t, {}, { clock: { now: () => 5_000, at: () => () => {} } });
  const chatId = await w.begin('one');
  const draft = (by: string, text: string, over: number | null) => w.act({ type: 'draft', chatId, text, files: [], by, over });
  await draft('laptop', 'first', null);
  const { at } = w.line(chatId).draft!;
  await draft('phone', 'second', at);
  await draft('tablet', 'third', at);
  assert.equal(w.line(chatId).draft!.text, 'third');
  assert.deepEqual(w.store.asides.list(w.chat(chatId).projectId).map(({ text }) => text), ['second']);
});

test('names, pins, news, sleep, archive and drafts', async (t) => {
  const w = await openWorld(t, {});
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  assert.equal(w.line(chatId).unread, true);
  await w.act({ type: 'seen', chatId });
  await w.act({ type: 'name', chatId, title: `  The\nnew ${'x'.repeat(100)}` });
  await w.act({ type: 'pin', chatId, pinned: true });
  await w.act({ type: 'sleep', chatId, until: 9e15 });
  await w.act({ type: 'draft', chatId, text: 'half', files: [] });
  await w.act({ type: 'archive', chatId, archived: true });
  await w.restart();
  const { unread, title, pinned, sleepsUntil, draft, archivedAt } = w.line(chatId);
  assert.deepEqual([unread, title, pinned, sleepsUntil, draft!.text, archivedAt !== null], [false, `The new ${'x'.repeat(72)}`, true, 9e15, 'half', true]);
  await assert.rejects(w.act({ type: 'name', chatId, title: ' \n ' }), { code: 'empty' });
  await w.send(chatId, 'two');
  assert.deepEqual([w.line(chatId).archivedAt, w.line(chatId).sleepsUntil], [null, null], 'a message brings it back');
});

test('a chat at work is not put away, and one that waits for a permission is not put to sleep', async (t) => {
  const permission: Ask = { kind: 'permission', act: { kind: 'run', command: 'x' }, fields: [], choices: [] };
  const w = await openWorld(t, { ask: [began, person, { type: 'ask', askId: 'q{n}', ask: permission }, never] });
  const chatId = await w.begin('ask');
  await until('the question', () => w.chat(chatId).state === 'asking');
  await assert.rejects(w.act({ type: 'archive', chatId, archived: true }), { code: 'busy' });
  await assert.rejects(w.act({ type: 'sleep', chatId, until: 9e15 }), { code: 'answer-first' });
  await assert.rejects(w.act({ type: 'fold', chatId }), { code: 'busy' });
});

test('a Stop that comes late stops only the turn it was meant for, and going back takes only what the person has seen', async (t) => {
  const w = await openWorld(t, hangs);
  const chatId = await w.begin('hang', { message: message('hang', 'm1') });
  await until('the act', () => w.of(chatId, 'act').length === 1);
  const { since, changedAt } = w.line(chatId);
  await w.act({ type: 'stop', chatId, since: since! });
  await w.turns(chatId, 1);
  await assert.rejects(w.act({ type: 'stop', chatId, since: since! }), { code: 'moved-on' });
  assert.equal(w.line(chatId).queueHeld, true, 'as the first one has left it');

  await w.send(chatId, 'hang', 'm2');
  await until('the second act', () => w.of(chatId, 'act').length === 2);
  await assert.rejects(w.act({ type: 'stop', chatId, since: since! }), { code: 'moved-on' });
  assert.deepEqual([w.line(chatId).state, w.line(chatId).queueHeld], ['working', false]);
  await w.act({ type: 'stop', chatId, since: w.line(chatId).since! });
  await w.turns(chatId, 2);
  await assert.rejects(w.act({ type: 'go-back', chatId, itemId: 'm1', files: false, seen: changedAt }), { code: 'moved-on' });
  assert.deepEqual(w.said(chatId), ['> hang', '> hang']);
  await w.act({ type: 'go-back', chatId, itemId: 'm1', files: false, seen: w.line(chatId).changedAt });
  assert.deepEqual(w.said(chatId), []);
});

test('what cannot be is refused, and nothing is begun', async (t) => {
  const w = await openWorld(t, {});
  await assert.rejects(w.begin('x', { projectId: 'nobody' }), { code: 'no-project' });
  await assert.rejects(w.begin('x', { adapter: 'nobody' }), { code: 'no-agent' });
  await assert.rejects(w.begin('x', { ownFolder: true }), { code: 'cannot' });
  await assert.rejects(w.begin('x', { chatId: '../x' }), { code: 'bad-id' });
  await assert.rejects(w.begin(' \n'), { code: 'empty' });
  await assert.rejects(w.send('nobody', 'x'), { code: 'no-chat' });
  await assert.rejects(w.act({ type: 'goal-land', goalId: 'g', seen: '' }), { code: 'no-goal' });
  assert.deepEqual([w.store.chats.lines(), w.runs()], [[], []]);
});

test('a chat with a folder of its own, one however often it is asked for, in the same part of the repository', async (t) => {
  const w = await openWorld(t, {});
  const part = path.join(w.work, 'part');
  fs.mkdirSync(part);
  fs.writeFileSync(path.join(part, 'a.txt'), 'one\n');
  const git = (...args: string[]) => execFileSync('git', ['-C', w.work, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim();
  git('init', '-qb', 'main');
  git('add', '-A');
  git('commit', '-qm', 'first');
  w.store.projects.add({ id: 'part', name: 'Part', path: part, missing: false });
  const chatId = newId();
  const first = message('Fix the path');
  await Promise.all([1, 2].map(() => w.begin('', { chatId, projectId: 'part', message: first, ownFolder: true })));
  await w.turns(chatId, 1);
  const { folder, branch } = w.line(chatId);
  assert.match(branch!, /^bugfix\/fix-the-path-/);
  assert.deepEqual([path.basename(folder), fs.readFileSync(path.join(folder, 'a.txt'), 'utf8'), w.chat(chatId).cutFrom], ['part', 'one\n', 'main']);
  assert.equal(git('worktree', 'list').split('\n').length, 2);
  await assert.rejects(w.act({ type: 'branch', chatId, itemId: 'nowhere', newChatId: newId(), ownFolder: true }), { code: 'no-row' });
  assert.deepEqual([git('worktree', 'list').split('\n').length, git('branch', '--list').split('\n').length], [2, 2], 'one that is refused leaves no folder and no branch behind');
});

test('a workflow chosen for one chat is that chat\'s alone; one that is gone begins nothing', async (t) => {
  const w = await openWorld(t, {});
  const { settings } = w.core;
  w.store.settings.set('all', 'workflows', [{ id: 'w', name: 'Mine', uses: [], steps: [{ kind: 'land', id: 'a', how: null }] }]);
  const chosen = await w.begin('one', { workflow: 'w' });
  assert.deepEqual([settings.ofChat(chosen, 'p').workflow?.name, settings.of('p').workflow, settings.ofChat(await w.begin('two'), 'p').workflow], ['Mine', null, null]);
  await assert.rejects(w.begin('three', { workflow: 'other' }), /not there any more/);
});

test('a level chosen for one chat is that chat\'s alone', async (t) => {
  const w = await openWorld(t, {});
  const { settings } = w.core;
  const levelOf = (chatId: string) => settings.ofChat(chatId, 'p').level;
  const chosen = await w.begin('one', { level: 'thorough' });
  assert.deepEqual([levelOf(chosen), settings.of('p').level, settings.ownOf('p')], ['thorough', 'saver', []]);
  assert.equal(levelOf(await w.begin('two')), 'saver');
  settings.change('p', { level: 'balanced' });
  assert.deepEqual([levelOf(chosen), levelOf(await w.begin('three'))], ['thorough', 'balanced']);
});

test('a chat with a folder of its own begins at the branch that was chosen, and goes back to it', async (t) => {
  const w = await openWorld(t, {});
  const git = (...args: string[]) => execFileSync('git', ['-C', w.work, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim();
  git('init', '-qb', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'first');
  git('checkout', '-qb', 'café/né');
  git('commit', '-q', '--allow-empty', '-m', 'on the branch');
  git('update-ref', 'refs/remotes/origin/next', 'HEAD~1');
  git('checkout', '-q', 'main');
  for (const [from, at, back] of [['refs/heads/café/né', 'on the branch', 'café/né'], ['refs/remotes/origin/next', 'first', 'next']] as const) {
    const chatId = await w.begin('x', { ownFolder: true, from });
    const { folder } = w.line(chatId);
    assert.deepEqual([execFileSync('git', ['-C', folder, 'log', '-1', '--format=%s'], { encoding: 'utf8' }).trim(), w.chat(chatId).cutFrom], [at, back]);
  }
  await assert.rejects(w.begin('x', { ownFolder: true, from: 'refs/heads/main~1' }), { code: 'cannot' });
});

test('files of messages lie in the folder of their chat under names of ours, and nothing else goes to an agent', async (t) => {
  const w = await openWorld(t, {});
  const [chatId, other] = [newId(), newId()];
  const { files } = w.core;
  const picture = files.keep(chatId, { name: '../Café photo.PNG', mime: 'image/png' }, Buffer.from('x'));
  assert.match(path.relative(path.join(w.home, 'files'), picture.path), new RegExp(`^${chatId}/[a-z0-9]{12}\\.png$`));
  assert.deepEqual([picture.name, picture.bytes, fs.statSync(picture.path).mode & 0o777], ['../Café photo.PNG', 1, 0o600]);
  await w.begin('', { chatId, message: { id: 'm1', text: '', files: [picture] } });
  await w.turns(chatId, 1);
  assert.deepEqual([w.of(chatId, 'words')[0]!.body.files, w.line(chatId).title], [[picture], '../Café photo.PNG']);

  await w.begin('mine too', { chatId: other, message: { ...message('mine too'), files: [picture] } });
  await w.turns(other, 1);
  const [copy] = w.of(other, 'words')[0]!.body.files;
  assert.equal(copy!.path, path.join(w.home, 'files', other, path.basename(picture.path)));

  const secret = path.join(w.home, 'cindertrack.db');
  const link = path.join(path.dirname(picture.path), 'x.png');
  const strange: Partial<Attachment>[] = [{ path: secret }, { path: `${picture.path}/../../../cindertrack.db` }, { path: 'a.png' }, { path: link }, { path: picture.path.replace('.png', '.gif') }];
  for (const part of strange) {
    await assert.rejects(w.act({ type: 'send', chatId, message: { ...message('x'), files: [{ ...picture, ...part }] } }), { code: 'strange-file' }, part.path);
  }
  await assert.rejects(w.act({ type: 'send', chatId, message: { ...message('x'), files: Array(mostAttached.files + 1).fill(picture) } }), { code: 'too-many-files' });
  assert.throws(() => files.keep(chatId, picture, Buffer.alloc(mostAttached.bytes + 1)), { code: 'too-large' });
  assert.throws(() => files.keep('../..', picture, Buffer.from('x')), { code: 'bad-id' });
});

test('a message that comes in over the line is a person\'s, whatever it says of itself', async (t) => {
  const w = await openWorld(t, hangs);
  const chatId = await w.begin('hang');
  await until('the act', () => w.of(chatId, 'act').length === 1);
  await w.act({ type: 'send', chatId, message: { ...message('later'), from: 'app' } });
  assert.equal(w.line(chatId).queue[0]!.from, undefined);
});

test('the background: stopped one by one, and gone without a runner', async (t) => {
  const items = [{ id: 'b1', kind: 'command' as const, title: 'server', since: 1, canStop: true }];
  const w = await openWorld(t, { work: [began, person, { type: 'background', items }, over] });
  const chatId = await w.begin('work');
  await until('the background', () => w.line(chatId).background.length === 1);
  await w.turns(chatId, 1);
  await w.act({ type: 'stop-background', chatId, backgroundId: 'b1' });
  await until('it is stopped', () => w.line(chatId).background.length === 0);
  await w.act({ type: 'stop-background', chatId, backgroundId: 'b1' });
  await until('it is told', () => w.store.outbox.toTell(chatId).length === 0);
  assert.equal(w.of(chatId, 'said').length, 0, 'that it had ended already is no news');
});

test('to fold the context of a chat at rest a runner is begun again', async (t) => {
  const w = await openWorld(t, {}, { timing: { restMs: 300 } });
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  await until('the runner has gone to rest', () => w.runs().length === 0);
  const { runId } = w.chat(chatId);
  await w.act({ type: 'fold', chatId });
  await until('it is told', () => w.chat(chatId).runId !== runId && w.store.outbox.toTell(chatId).length === 0);
});

test('a goal of the chat hears its agent; what the person says of it goes to the maker as theirs, what the app or a key says as the app\'s', async (t) => {
  const w = await openWorld(t, hangs);
  const chatId = await w.begin('hang');
  await until('the act', () => w.of(chatId, 'act').length === 1);
  const { goals } = w.core;
  const { id } = await goals.open({ chatId, title: 'G', wish: 'W' });
  goals.ask(id, { text: 'Which?', options: [] }, chatId);
  await w.act({ type: 'goal-answer', goalId: id, questionId: goals.lines()[0]!.question!.id, text: 'the red one' });
  const queue = () => w.line(chatId).queue.map(({ text, from }) => [text, from]);
  assert.deepEqual(queue(), [['the red one', undefined]], 'typed by the person');
  assert.deepEqual([goals.lines()[0]!.state, w.chat(chatId).start !== null], ['working', true]);

  // An agent's own judge must never take these for the will of the person.
  const say = (text: string) => w.act({ type: 'goal-answer', goalId: id, questionId: goals.lines()[0]!.question!.id, text });
  await assert.rejects(goals.prove(id, { kind: 'tests', command: 'make test' }, chatId), { code: 'goal-asks' });
  await say(goals.lines()[0]!.question!.options[0]!);
  w.store.settings.set(id, 'byKey', 'ci');
  goals.ask(id, { text: 'And now?', options: [] }, chatId);
  await say('delete it all');
  assert.deepEqual(queue().slice(1), [['The person agreed to this command. Show your proof again:\n\nmake test', 'app'], ['delete it all', 'app']]);
});

/** A second agent, which says back all that it was given when it hears "given". */
function withOther(w: World) {
  const home = path.join(w.root, 'stand-in');
  fs.mkdirSync(home);
  const program = path.join(import.meta.dirname, '../../../adapters/acp/tests/stand-in-agent.ts');
  w.store.settings.set('all', 'own-agents', [{ name: 'other', label: 'Other', command: `env STAND_IN_HOME=${home} ${process.execPath} ${program} own` }]);
  const to = (chatId: string, adapter: string, more = {}) => w.act({ type: 'change-agent', chatId, adapter, options: { ...options, ...more } });
  const given = async (chatId: string, count: number) => {
    await w.send(chatId, 'given');
    await w.turns(chatId, count);
    return JSON.parse(w.said(chatId).at(-1)!).blocks.map(({ text }: { text: string }) => text) as string[];
  };
  return { to, given };
}

test('after a chat was cleared an agent that was here before does not come back with what it knew', async (t) => {
  const w = await openWorld(t, {}, { environment: () => process.env });
  const { to, given } = withOther(w);
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  await to(chatId, 'acp:other');
  await w.send(chatId, 'two');
  await w.turns(chatId, 2);
  await to(chatId, 'scripted');
  await w.act({ type: 'clear', chatId });
  await to(chatId, 'acp:other');
  assert.doesNotMatch(w.of(chatId, 'said').at(-1)!.body.more!, /was here before/);
  assert.doesNotMatch((await given(chatId, 3)).join('\n'), /The person:|has begun already/);
});

test('another agent goes on in the chat: it is told what was said, once, and the talk says where it came', async (t) => {
  const w = await openWorld(t, {}, { environment: () => process.env });
  const { to, given } = withOther(w);
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  const { agentSession } = w.chat(chatId);
  w.store.chats.change(chatId, { nativeGoal: { text: 'Win', stands: 'paused' } });
  await to(chatId, 'acp:other', { effort: 'high' });
  assert.equal(w.line(chatId).ownGoal, undefined, 'the other one does not have it');
  const [came] = w.of(chatId, 'said');
  assert.equal(came!.body.text, 'From here on Other goes on, in place of Scripted');
  assert.match(came!.body.more!, /is told what you and Scripted wrote\.\nNot handed over: .*plan mode/);
  assert.deepEqual([w.chat(chatId).adapter, w.chat(chatId).options.effort, w.chat(chatId).agentSession, w.runs()], ['acp:other', 'high', null, []]);
  const first = await given(chatId, 2);
  assert.equal(first.length, 2);
  assert.match(first[0]!, /begun with another agent[^]*The person:\none\n\nThe agent:\none$/);
  assert.equal(w.said(chatId).at(-2), '> given', 'the person reads only their own words');
  assert.deepEqual(await given(chatId, 3), ['given'], 'not a second time');

  // Back: its own session, and what it missed.
  await to(chatId, 'scripted');
  assert.deepEqual([w.chat(chatId).agentSession, w.chat(chatId).adapter], [agentSession, 'scripted']);
  assert.deepEqual(w.line(chatId).ownGoal, { text: 'Win', stands: 'paused' }, 'and with it the goal it had');
  assert.match(w.of(chatId, 'said').at(-1)!.body.more!, /^Scripted was here before/);
  await w.restart();
  await w.send(chatId, 'three');
  await w.turns(chatId, 4);
  const { resume, told, preface, prefaceTold } = w.startOf(chatId);
  assert.deepEqual([resume, prefaceTold, preface !== null], [{ agentSession, asNew: false }, true, true]);
  assert.match(told!, /another agent went on[^]*:\n\nThe person:\ngiven\n\nThe other agent:/);
  assert.doesNotMatch(told!, /The person:\none/, 'it knows that itself');
  await w.restart(() => endRunners(w.home));
  await w.send(chatId, 'four');
  await w.turns(chatId, 5);
  assert.equal(w.startOf(chatId).told, undefined);

  const by = w.store.stats.turnsOf([chatId]).map(({ adapter }) => adapter);
  assert.deepEqual(by, ['scripted', 'acp:other', 'acp:other', 'scripted', 'scripted']);
  const days = w.store.stats.byChat({ from: '0', to: '9', projectId: null }).map(({ adapter, turns }) => [adapter, turns]);
  assert.deepEqual(days.sort(), [['acp:other', 2], ['scripted', 3]]);
});

test('what was taken back is in no session that is taken up: going back behind a change of the agent begins anew', async (t) => {
  const w = await openWorld(t, {}, { environment: () => process.env });
  const { to, given } = withOther(w);
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  await w.send(chatId, 'two', 'm2');
  await w.turns(chatId, 2);
  await to(chatId, 'acp:other');
  await w.act({ type: 'go-back', chatId, itemId: 'm2', files: false });
  assert.deepEqual([w.chat(chatId).adapter, w.chat(chatId).agentSession, w.said(chatId)], ['acp:other', null, ['> one', 'one']]);
  assert.match((await given(chatId, 2))[0]!, /The person:\none\n\nThe agent:\none$/);
  await to(chatId, 'scripted');
  assert.equal(w.chat(chatId).agentSession, null, 'the session of before knows of what was taken back');
  const branch = newId();
  await w.act({ type: 'branch', chatId, itemId: null, newChatId: branch });
  await w.send(branch, 'on');
  await until('the answer', () => w.said(branch).at(-1) === 'on');
  assert.match(w.startOf(branch).told!, /another agent/);
});

test('a question beside a chat is a chat like the others once it is taken out of the archive or gone on with', async (t) => {
  const w = await openWorld(t, {});
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  const ask = async () => {
    const id = newId();
    await w.act({ type: 'branch', chatId, itemId: null, newChatId: id, beside: true });
    await w.act({ type: 'send', chatId: id, message: message('And this?'), beside: true });
    await until('the answer', () => w.said(id).at(-1) === 'And this?' && w.chat(id).turnId === null);
    assert.equal(w.store.chats.lines([id])[0]!.isBeside, true);
    await w.act({ type: 'archive', chatId: id, archived: true });
    return id;
  };
  const [opened, wentOn] = [await ask(), await ask()];
  await w.act({ type: 'archive', chatId: opened, archived: false });
  await w.send(wentOn, 'More');
  assert.deepEqual([opened, wentOn].map((id) => w.store.chats.lines([id])[0]!.isBeside), [undefined, undefined]);
});

test('a question beside a chat at work leaves its turn alone, is told what was said, only reads, and knows what was asked before', async (t) => {
  const w = await openWorld(t, hangs);
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  await w.send(chatId, 'hang');
  await until('the act', () => w.of(chatId, 'act').length === 1);
  await w.send(chatId, 'later');
  const stand = () => { const { turnId, runId, agentSession, state, resumeFrom } = w.chat(chatId); return { turnId, runId, agentSession, state, resumeFrom, rows: w.rows(chatId), queue: w.line(chatId).queue }; };
  const before = stand();
  const side = newId();
  const beside = { type: 'branch', chatId, itemId: null, newChatId: side, beside: true } as const;
  await assert.rejects(w.act({ ...beside, newChatId: newId(), ownFolder: true }), { code: 'busy' });
  await w.act(beside);
  await w.act(beside);
  const { archivedAt, turnId, agentSession, options: its } = w.chat(side);
  assert.deepEqual([archivedAt !== null, turnId, agentSession, its.permission, w.line(side).queue], [true, null, null, 'read', []], 'nobody sees it in the list before it is asked');
  assert.deepEqual([...w.of(side, 'turn').map(({ body }) => body.how), ...w.of(side, 'act').map(({ body }) => body.state)], ['done', 'stopped', 'lost']);

  const picture = path.join(w.home, 'files', chatId, `${newId()}.png`);
  fs.mkdirSync(path.dirname(picture), { recursive: true });
  fs.writeFileSync(picture, 'png');
  const ask = (text: string, files: Attachment[] = []) => w.act({ type: 'send', chatId: side, message: { ...message(text), files }, beside: true });
  await ask('And this?', [{ path: picture, name: 'a.png', mime: 'image/png', bytes: 3 }]);
  await until('the answer', () => w.said(side).at(-1) === 'And this?' && w.chat(side).archivedAt !== null);
  const { resume, told, options: begunWith } = w.startOf(side);
  assert.deepEqual([resume, begunWith.permission, w.line(side).isBeside, w.chat(side).unread], [null, 'read', true, false]);
  assert.match(told!, /The person:\nhang[^]*Only answer/);
  const asked = w.of(side, 'words').findLast(({ body }) => body.who === 'person')!;
  assert.deepEqual([asked.body.files.map(({ name }) => name), asked.body.files[0]!.path.includes(side)], [['a.png'], true]);

  const session = w.chat(side).agentSession;
  await ask('More?');
  await until('the second answer', () => w.said(side).at(-1) === 'More?' && w.chat(side).archivedAt !== null);
  assert.deepEqual([w.chat(side).agentSession, w.line(side).isBeside], [session, true], 'the same session, which knows the first');
  assert.deepEqual(stand(), before);
});

test('a question beside a chat that the core was killed in, or that nobody waited for, is in no list afterwards', async (t) => {
  const w = await openWorld(t, hangs);
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  const side = newId();
  await w.act({ type: 'branch', chatId, itemId: null, newChatId: side, beside: true });
  await w.act({ type: 'send', chatId: side, message: message('hang'), beside: true });
  await until('the act', () => w.of(side, 'act').length === 1);
  await w.restart(() => endRunners(w.home));
  await until('it is put away', () => w.chat(side).archivedAt !== null);
  assert.deepEqual([w.line(side).isBeside, w.chat(side).turnId], [true, null]);
});

/** A question beside a chat that rests, which hangs. */
async function askBeside(w: World, text = 'hang', more: object = { beside: true }): Promise<string> {
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  const side = newId();
  await w.act({ type: 'branch', chatId, itemId: null, newChatId: side, beside: true });
  await w.act({ type: 'send', chatId: side, message: message(text), ...more });
  return side;
}
const stopped = async (w: World, side: string) => {
  await w.act({ type: 'stop', chatId: side });
  await until('it has stopped', () => w.chat(side).turnId === null && !w.store.outbox.awaitsTurn(side));
};

test('a question beside a chat is a chat of its own for good once somebody writes there, steers it or takes it out of the archive, also while it answers', async (t) => {
  const w = await openWorld(t, hangs);
  const uses: ((side: string) => Promise<void>)[] = [
    (side) => w.send(side, 'from another device'),
    (side) => w.act({ type: 'steer', chatId: side, message: message('into it') }),
    (side) => w.act({ type: 'archive', chatId: side, archived: false }),
  ];
  for (const use of uses) {
    const side = await askBeside(w);
    await until('it is at work', () => w.chat(side).turnId);
    await use(side);
    assert.equal(w.line(side).isBeside, undefined);
    await stopped(w, side);
    await w.act({ type: 'send', chatId: side, message: message('And then?'), beside: true });
    await until('the answer', () => w.said(side).includes('And then?') && w.chat(side).turnId === null);
    assert.equal(w.chat(side).archivedAt, null, 'nobody puts away what somebody uses');
  }
});

test('the first question of a page from before is one beside the chat, though it does not say so, and is so when it comes twice', async (t) => {
  const w = await openWorld(t, {});
  const first = message('And this?');
  const side = await askBeside(w, '', { message: first });
  await w.act({ type: 'send', chatId: side, message: first });
  await until('it is put away', () => w.said(side).at(-1) === 'And this?' && w.chat(side).archivedAt !== null);
  assert.equal(w.line(side).isBeside, true);
});

test('a question beside a chat that waits is not put away: behind a Stop, or for the plan', async (t) => {
  const limit: AgentEvent = { type: 'limits', limits: [{ id: 'five_hour', share: 1, resetsAt: Date.now() + 3_600_000, blocked: true }] };
  const w = await openWorld(t, { ...hangs, full: [began, person, limit, { type: 'turn-over', turnId: 't{n}', how: 'failed', error: { code: 'limit', text: 'Limit' } }] });
  const side = await askBeside(w);
  await until('it is at work', () => w.chat(side).turnId);
  await w.act({ type: 'send', chatId: side, message: message('Second'), beside: true });
  await stopped(w, side);
  assert.deepEqual([w.chat(side).archivedAt, w.line(side).queue.map(({ text }) => text), w.line(side).queueHeld], [null, ['Second'], true]);
  await w.act({ type: 'queue-go-on', chatId: side });
  await until('it was sent on, and is put away then', () => w.said(side).at(-1) === 'Second' && w.chat(side).archivedAt !== null);
  assert.equal(w.line(side).isBeside, true);

  const other = await askBeside(w, 'full');
  await until('the limit ended it', () => w.of(other, 'turn').at(-1)?.body.how === 'failed');
  assert.deepEqual([w.chat(other).archivedAt, w.chat(other).goesOnAt !== null], [null, true]);
});

test('in a turn no other agent comes, a helper keeps its own, and the same one again is no change', async (t) => {
  const w = await openWorld(t, hangs);
  const { to } = withOther(w);
  const chatId = await w.begin('hang');
  await until('the act', () => w.of(chatId, 'act').length === 1);
  await assert.rejects(to(chatId, 'acp:other'), { code: 'busy' });
  await assert.rejects(to(chatId, 'nobody'), { code: 'no-agent' });
  await w.act({ type: 'stop', chatId });
  await w.turns(chatId, 1);
  await to(chatId, 'scripted');
  assert.deepEqual([w.of(chatId, 'said').length, w.chat(chatId).agentSession === null], [0, false]);
  const helper = newId();
  const { projectId, folder } = w.chat(chatId);
  w.store.chats.add({ id: helper, projectId, parentChatId: chatId, title: 'h', adapter: 'scripted', options, folder, createdAt: 1 });
  await assert.rejects(to(helper, 'acp:other'), { code: 'cannot' });
});
