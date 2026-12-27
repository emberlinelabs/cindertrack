// The same words for several models: each has a chat and a folder of its own, and one of them is taken home.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { newId } from '../../../protocol/ids.ts';
import { ready, works } from '../../goals/tests/ready.ts';
import { read, sh } from '../../git/tests/repositories.ts';
import { until } from './world.ts';

test('each says first whose it is, keeps that name, and lands under the words alone', async (t) => {
  const { w, folder, settled } = await ready(t, { work: works('true'), 'Add the tax': works('echo tax > tax.txt') }, { how: 'commit' });
  const compared = 'comparedabcd';
  const both = [];
  for (const name of ['Small', 'Big: fast']) {
    const chatId = await w.begin('Add the tax', { projectId: 'r', ownFolder: true, compared: { id: compared, name } });
    await w.turns(chatId, 1);
    both.push(chatId);
  }
  const lines = both.map((id) => w.line(id));
  assert.deepEqual(lines.map(({ title, compared }) => [title, compared]), [['Small: Add the tax', compared], ['Big fast: Add the tax', compared]]);
  assert.notEqual(lines[0]!.folder, lines[1]!.folder);
  assert.equal(w.store.settings.get(both[0]!, 'named-by') ?? 'person', 'person');
  const { how, lands } = (await w.core.home.of(both[0]!)).ways[0]!;
  const goalId = newId();
  await w.act({ type: 'goal-home', goalId, chatId: both[0]!, how, seen: lands.seen });
  await settled(goalId);
  await until('it is there', () => read(folder, 'tax.txt') === 'tax\n');
  assert.equal(sh(folder, 'log', '-1', '--format=%s', 'main'), 'Add the tax');
});
