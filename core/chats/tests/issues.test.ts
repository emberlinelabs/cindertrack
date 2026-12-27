import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AgentEvent } from '../../../protocol/events.ts';
import { newId } from '../../../protocol/ids.ts';
import type { IssueLine } from '../../../protocol/git.ts';
import { issueIn, issueText } from '../../git/requests.ts';
import { issuesOn } from '../issues.ts';
import { openWorld } from './world.ts';

const address = 'https://github.com/o/r/issues/12';
const issue = { number: 12, title: 'Cart is wrong', address, open: true, labels: [], at: 1 };
const text = issueText({ ...issue, author: 'x', text: 'It adds twice', comments: [] });
const turn: AgentEvent[] = [{ type: 'turn-began', turnId: 't' }, { type: 'turn-over', turnId: 't', how: 'done' }];

test('the issue a message was begun with is read out of it, as long as it stands there whole', () => {
  assert.deepEqual(issueIn(`${text}\n\nPlease mend it`), { number: 12, title: 'Cart is wrong', address });
  for (const other of ['', `See ${text}`, address, text.replace('/issues/12\n', '/issues/13\n')]) assert.equal(issueIn(other), null);
});

test('a chat begun with an issue is tied to it, a branch of it too; the link is taken away and comes back', async (t) => {
  const w = await openWorld(t, { [text]: turn });
  const chatId = await w.begin(text);
  await w.turns(chatId, 1);
  const its = { number: 12, title: 'Cart is wrong', address };
  assert.deepEqual([w.line(chatId).issue, w.line(chatId).title], [its, 'Cart is wrong']);
  const branch = newId();
  await w.act({ type: 'branch', chatId, itemId: null, newChatId: branch });
  assert.deepEqual(w.line(branch).issue, its);
  await w.act({ type: 'issue', chatId, issue: null });
  assert.equal(w.line(chatId).issue, undefined);
  await w.act({ type: 'issue', chatId, issue: its });
  assert.deepEqual(w.line(chatId).issue, its);
});

test('GitHub is asked once in half an hour, however many look; what it says stands with every chat of that issue', async (t) => {
  const w = await openWorld(t, { [text]: turn });
  const [one, two] = [await w.begin(text), await w.begin(text)];
  let time = 1_000_000;
  let asked = 0;
  let now: IssueLine | null = { ...issue, open: true };
  const issues = issuesOn({ store: w.store, now: () => time, read: async () => (asked++, now ? { state: 'issue', issue: now } : { state: 'no-gh' }) });
  await Promise.all([issues.look(one), issues.look(two), issues.look(one)]);
  assert.deepEqual([asked, w.line(one).issue!.open, w.line(two).issue!.open], [1, true, true]);
  now = { ...issue, open: false };
  time += 29 * 60_000;
  await issues.look(one);
  assert.equal(asked, 1);
  time += 2 * 60_000;
  await issues.look(one);
  assert.deepEqual([asked, w.line(two).issue!.open], [2, false]);
  now = null;
  time += 31 * 60_000;
  await issues.look(one);
  assert.deepEqual([asked, w.line(one).issue!.open], [3, false], 'without an answer it stays as it was');
});
