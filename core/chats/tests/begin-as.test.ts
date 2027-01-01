import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { Places } from '../../../adapters/places.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { newId } from '../../../protocol/ids.ts';
import { openWorld, options, until, type World } from './world.ts';

/** The scripted agent reads agents of one's own from files, as others do. */
function withOwnAgents(w: World, files: Record<string, string>) {
  const side = (folder: string) => ({ instructions: [], skills: [], servers: [], helpers: { folder: path.join(folder, 'agents'), format: 'md' as const } });
  const places: Places = { id: 'scripted', label: 'Scripted', person: () => side(path.join(w.root, 'person')), project: (folder) => side(folder) };
  w.core.services.agents.ownPlaces = () => [places];
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(w.root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
}

test('a chat begins as an agent of one\'s own, with its words and its model, and stays that one', async (t) => {
  const w = await openWorld(t, {});
  withOwnAgents(w, {
    'work/agents/reader.md': '---\nname: reader\ndescription: Reads\nmodel: big\n---\n\nRead it twice.\n',
    'person/agents/reader.md': '---\nname: reader\n---\n\nNot this one: the project has its own.\n',
    'person/agents/writer.md': '---\nname: writer\nmodel: inherit\n---\n\nWrite.\n',
  });
  const chatId = await w.begin('one', { options: { ...options, as: 'reader' } });
  await w.turns(chatId, 1);
  const { as, options: its } = w.startOf(chatId);
  assert.deepEqual([as, its.model], [{ name: 'reader', words: 'Read it twice.' }, 'big']);
  // The file may change, and nobody becomes another one in the middle of a chat.
  fs.writeFileSync(path.join(w.root, 'work/agents/reader.md'), 'Something else');
  await w.act({ type: 'change', chatId, options: { as: 'writer', effort: 'low' } });
  assert.deepEqual([w.chat(chatId).options.as, w.chat(chatId).options.effort], ['reader', 'low']);
  const pid = await w.pidOf(chatId);
  await w.restart(() => void process.kill(pid, 'SIGKILL'));
  await w.send(chatId, 'two');
  await w.turns(chatId, 2);
  assert.equal(w.startOf(chatId).as!.words, 'Read it twice.');

  withOwnAgents(w, {});
  const plain = await w.begin('three', { options: { ...options, model: 'small', as: 'writer' } });
  await w.turns(plain, 1);
  assert.equal(w.startOf(plain).options.model, 'small');
});

test('a chat begins as an agent that the program itself brings along, also after a restart; one of the same name that the person wrote goes first', async (t) => {
  const w = await openWorld(t, {});
  withOwnAgents(w, { 'person/agents/writer.md': '---\nname: writer\n---\n\nWrite.\n' });
  const told = () => w.core.services.agents.agentsOf('scripted', null);
  assert.deepEqual(await told(), [{ name: 'explorer', about: 'Looks around and changes nothing' }, { name: 'writer', about: 'Another one' }]);
  await w.restart();
  withOwnAgents(w, {});
  for (const [as, words] of [['explorer', ''], ['writer', 'Write.']] as const) {
    const chatId = await w.begin(as, { options: { ...options, as } });
    await w.turns(chatId, 1);
    assert.deepEqual(w.startOf(chatId).as, { name: as, words });
  }
});

test('one that is not there any more begins nothing', async (t) => {
  const w = await openWorld(t, {});
  withOwnAgents(w, {});
  const chatId = await w.begin('one', { options: { ...options, as: 'gone' } });
  await until('the reason', () => w.of(chatId, 'said').some(({ body }) => body.text.includes('"gone" is not there any more')));
  assert.equal(w.of(chatId, 'turn').length, 0);
});

const began: AgentEvent = { type: 'turn-began', turnId: 't{n}' };
const over: AgentEvent = { type: 'turn-over', turnId: 't{n}', how: 'done' };

test('what the agent suggests stands beside the chat until the next turn, and is asked for only by a switch, as is a summary ahead', async (t) => {
  const w = await openWorld(t, { one: [began, { step: 'person' }, over, { type: 'suggested', text: 'Now the tests' }], two: [began, { step: 'person' }, { step: 'await', command: 'stop' }] });
  const chatId = await w.begin('one');
  await until('the suggestion', () => w.line(chatId).suggested === 'Now the tests');
  assert.equal(w.startOf(chatId).suggests, undefined);
  assert.equal(w.startOf(chatId).notesAhead, undefined);
  await w.send(chatId, 'two');
  await until('the next turn', () => w.line(chatId).state === 'working');
  assert.equal(w.line(chatId).suggested, undefined);
  w.store.settings.set('all', 'suggest-next', true);
  w.store.settings.set('all', 'notes-ahead', true);
  const other = await w.begin('one');
  await w.turns(other, 1);
  assert.equal(w.startOf(other).suggests, true);
  assert.equal(w.startOf(other).notesAhead, true);
});

function gitIn(t: TestContext, folder: string) {
  const git = (...args: string[]) => execFileSync('git', ['-C', folder, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim();
  git('init', '-qb', 'main');
  fs.writeFileSync(path.join(folder, 'a.txt'), 'a\n');
  git('add', '.');
  git('commit', '-qm', 'first');
  return git;
}

test('a branch in a folder of its own is cut from the last commit, and its agent is told what was said and where', async (t) => {
  const w = await openWorld(t, { more: [{ type: 'turn-began', turnId: 'more' }, { step: 'person' }, { type: 'turn-over', turnId: 'more', how: 'done' }] });
  const git = gitIn(t, w.work);
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  const newChatId = newId();
  const wish = { type: 'branch', chatId, itemId: null, newChatId, ownFolder: true } as const;
  await Promise.all([w.act(wish), w.act(wish)]);
  const { folder, branch } = w.line(newChatId);
  assert.notEqual(folder, w.work);
  assert.deepEqual([fs.readFileSync(path.join(folder, 'a.txt'), 'utf8'), git('worktree', 'list').split('\n').length], ['a\n', 2]);
  assert.deepEqual([w.said(newChatId), w.line(chatId).folder], [['> one', 'one'], w.work]);
  await w.send(newChatId, 'more');
  await w.turns(newChatId, 2);
  const { resume, told } = w.startOf(newChatId);
  assert.equal(resume, null);
  assert.match(told!, /This was said in it so far:\n\nThe person:\none[^]*This conversation worked in .*work before/);
  // A branch of that one goes on from its branch.
  git('-C', folder, 'commit', '-q', '--allow-empty', '-m', 'on it');
  const again = newId();
  await w.act({ type: 'branch', chatId: newChatId, itemId: null, newChatId: again, ownFolder: true });
  assert.equal(git('-C', w.line(again).folder, 'log', '-1', '--format=%s'), 'on it');
  assert.notEqual(w.line(again).branch, branch);
});

test('without a repository there is no folder of its own, and no chat is left of it', async (t) => {
  const w = await openWorld(t, {});
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  const newChatId = newId();
  await assert.rejects(w.act({ type: 'branch', chatId, itemId: null, newChatId, ownFolder: true }), { code: 'cannot' });
  assert.equal(w.chat(newChatId) ?? null, null);
});
