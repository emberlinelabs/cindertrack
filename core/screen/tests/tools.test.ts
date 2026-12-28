import assert from 'node:assert/strict';
import { test } from 'node:test';

import { shownPages, type Show } from '../../../protocol/screen.ts';
import { listed } from '../../agent-tools/tools.ts';
import type { Chat } from '../../store/chats.ts';
import type { Became } from '../shows.ts';
import { screenOn, type Arranges } from '../tools.ts';

function world() {
  const seen: { what: Show; closed: boolean }[] = [];
  const now = { arranges: 'asked' as Arranges, became: 'shown' as Became };
  const screen = screenOn({
    store: { surfaces: { lines: (ids: string[]) => ids.flatMap((id) => (id.startsWith('of-') ? [{ id, chatId: id.slice(3) }] : [])) } } as never,
    shows: { async show(_, what, { closed = false } = {}) { seen.push({ what, closed }); return now.became; } },
    arranges: () => now.arranges,
    hasTerminal: async (_, id) => id === 'shell1',
    hasFile: async (_, name) => name === 'web/app.tsx:12',
  });
  const chat = { id: 'a', projectId: 'p', parentChatId: null } as Chat;
  const show = (input: object, of = chat) => {
    const [one] = screen.tools(of);
    return one!.run({ chat: of, input: one!.shape.parse(input) } as never);
  };
  return { screen, chat, now, seen, show };
}

test('an agent opens a page beside the chat and is told what the person sees of it', async () => {
  const { show, seen, now } = world();
  assert.deepEqual(await show({ page: 'terminal', path: 'shell1' }), { ok: true, text: 'The person sees it now, beside the chat.' });
  now.became = 'offered';
  assert.match((await show({ page: 'files', path: 'web/app.tsx:12' })).text, /a button that opens it/);
  now.became = 'later';
  assert.match((await show({ page: 'changes' })).text, /opens when they have this chat/);
  now.became = 'nobody';
  assert.match((await show({ page: 'changes', close: true })).text, /not open/);
  assert.deepEqual(seen, [
    { what: { view: 'terminal', path: 'shell1' }, closed: false }, { what: { view: 'files', path: 'web/app.tsx:12' }, closed: false },
    { what: { view: 'changes' }, closed: false }, { what: { view: 'changes' }, closed: true },
  ]);
});

test('a file that is not there is not said to be seen, and what the person keeps open is not said to be closed', async () => {
  const { show, seen, now } = world();
  assert.deepEqual(await show({ page: 'files', path: '../secret' }), { ok: false, text: 'Nothing was opened. There is no file "../secret" that can be shown here.' });
  assert.deepEqual(seen, []);
  now.became = 'offered';
  assert.match((await show({ page: 'changes', close: true })).text, /It stays/);
});

test('it opens no terminal and no screen that is not its own', async () => {
  const { show, seen } = world();
  assert.match((await show({ page: 'terminal', path: 'other' })).text, /no terminal "other" for you/);
  for (const path of ['of-b', 'gone', undefined]) assert.equal((await show({ page: 'surface', path })).ok, false);
  assert.equal((await show({ page: 'surface', path: 'of-a' })).ok, true);
  assert.equal(seen.length, 1);
});

test('what the person holds an agent with has no name an agent could open', () => {
  const { screen, chat } = world();
  assert.deepEqual([...shownPages].sort(), ['browser', 'changes', 'files', 'flow', 'goals', 'simulator', 'stats', 'surface', 'terminal']);
  for (const page of ['settings', 'permission', 'chat', 'new', 'pair', 'schedules', 'goal']) assert.equal(screen.tools(chat)[0]!.shape.safeParse({ page }).success, false, page);
});

test('switched off there is no tool, and nothing is opened by the way either; whoever works for another agent never does', async () => {
  const { screen, chat, now, seen } = world();
  const helper = { ...chat, parentChatId: 'a' };
  assert.deepEqual(screen.tools(helper), []);
  assert.match(await screen.showTo(helper, { view: 'browser' }), /Only the agent the person talks to/);
  now.arranges = 'off';
  assert.deepEqual(screen.tools(chat), []);
  assert.match(await screen.showTo(chat, { view: 'browser' }), /does not want/);
  assert.equal(seen.length, 0);
});

test('it is told whether to wait for a wish, and costs little', (t) => {
  const { screen, chat, now } = world();
  assert.match(screen.tools(chat)[0]!.says!, /when the person asks/);
  now.arranges = 'free';
  assert.match(screen.tools(chat)[0]!.says!, /whenever it helps/);
  const tokens = JSON.stringify(screen.tools(chat).map(listed)).length / 3.6;
  t.diagnostic(`${Math.round(tokens)} tokens`);
  assert.ok(tokens < 210, String(tokens));
});

test('a look is only proposed, and nothing but a look can be', async () => {
  const { screen, chat, seen } = world();
  const propose = (look?: unknown) => screen.tools(chat)[1]!.run({ chat, input: { look } } as never);
  assert.match((await propose()).text, /^palette: cinder .*jade/m);
  assert.deepEqual(await propose({ palette: 'jade', layout: 'track' }), { ok: true, text: 'The person sees it in the chat and can try it. Nothing has changed until they take it; do not wait for that.' });
  for (const wrong of [{}, { palette: 'mud' }, { agentsScreen: 'free' }, { palette: 'jade', caps: null }, { keys: {} }, 'jade']) assert.equal((await propose(wrong)).ok, false, JSON.stringify(wrong));
  assert.equal(seen.length, 0);
});
