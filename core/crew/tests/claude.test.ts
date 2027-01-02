// The real `claude` as parent and as helper, on a stand-in for its provider: no account is used.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { openWorld as openClaude } from '../../../adapters/claude/tests/world.ts';
import { openWorld, options, until } from '../../chats/tests/world.ts';

const { environment, standIn } = await openClaude();

test('Claude gives work to Claude, waits for it, and hears of another by a message; the helper has no helpers of any kind', async (t) => {
  const w = await openWorld(t, {}, { environment: () => environment });
  w.core.settings.change('all', { delegation: { how: 'same', providers: [], atOnce: 3 }, surfaces: false });
  const start = (task: string, name: string) => `call: mcp__cindertrack__helper_start ${JSON.stringify({ task, name })}`;

  const chatId = await w.begin([start('say: Blue it is', 'fox'), 'call: mcp__cindertrack__helper_wait {}', 'say: Heard'].join('\n'), { adapter: 'claude', options: { ...options, permission: 'free' } });
  await w.turns(chatId, 1);
  const acts = w.of(chatId, 'act').map(({ body }) => body);
  assert.deepEqual(acts.map(({ state }) => state), ['ok', 'ok']);
  assert.match(acts[1]!.output!.text!, /"fox"[^]*Blue it is/);
  await until('the act shows that it was told', () => w.store.helpers.owed().length === 0);
  const [fox] = w.store.helpers.ofParent(chatId);
  assert.deepEqual(w.said(fox!.id), ['> say: Blue it is', 'Blue it is']);
  const its = standIn.asked.findLast(({ prompt }) => prompt.includes('Blue it is') && !prompt.includes('helper_start'))!;
  assert.deepEqual(its.tools.filter((name) => /^(Agent|Task)$|helper_|goal_open/.test(name)), []);
  assert.match(JSON.stringify(its.body), /You are called \\"fox\\"/);

  // Nobody waits for this one: it comes as a turn of its own, once.
  await w.send(chatId, `${start('say: Green after all', 'owl')}\nsay: Gone on`);
  await w.turns(chatId, 3);
  const last = w.of(chatId, 'words').filter(({ body }) => body.from === 'app');
  assert.deepEqual([last.length, /"owl"[^]*Green after all/.test(last[0]!.body.text)], [1, true]);
  assert.deepEqual([w.store.helpers.owed(), standIn.strayed], [[], []]);
});

test('an end that a wait brings from behind the turn is told once', async (t) => {
  // Claude puts a call of a server that lasts behind the turn, after two minutes if nobody says otherwise.
  const w = await openWorld(t, {}, { environment: () => ({ ...environment, CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: '1000' }) });
  w.core.settings.change('all', { delegation: { how: 'same', providers: [], atOnce: 3 }, surfaces: false });
  const start = `call: mcp__cindertrack__helper_start ${JSON.stringify({ task: 'run: sleep 5\nsay: Blue it is', name: 'fox' })}`;
  const chatId = await w.begin([start, 'call: mcp__cindertrack__helper_wait {}', 'say: I wait'].join('\n'), { adapter: 'claude', options: { ...options, permission: 'free' } });
  await w.turns(chatId, 2);
  await until('nothing is left to tell', () => w.store.helpers.owed().length === 0);
  assert.deepEqual(w.line(chatId).queue, []);
  await w.turns(chatId, 2);
  assert.deepEqual(w.of(chatId, 'turn').map(({ body }) => body.woken), [false, true]);
  assert.deepEqual(w.of(chatId, 'words').filter(({ body }) => body.from === 'app'), []);
  const wait = w.of(chatId, 'act').map(({ body }) => body).at(-1)!;
  assert.deepEqual([wait.state, wait.output?.text ?? ''], ['ok', '']);
});
