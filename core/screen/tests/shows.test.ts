import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ServerFrame } from '../../../protocol/wire.ts';
import { createShows, type Viewer } from '../shows.ts';

type Shown = Extract<ServerFrame, { type: 'show' }>;

function world() {
  let time = 0;
  const shows = createShows({ now: () => time, patience: 20 });
  const window = (chatId: string | null, visible = true) => {
    const got: Shown[] = [];
    const viewer: Viewer & { got: Shown[] } = { got, screen: { visible, chatId }, send: (frame) => void got.push(JSON.parse(frame)) };
    shows.look(viewer);
    return viewer;
  };
  return { shows, window, pass: (ms: number) => void (time += ms) };
}
const terminal = { view: 'terminal', path: 'shell1' } as const;

test('what an agent shows goes to the windows that show its chat, and it hears what became of it', async () => {
  const { shows, window } = world();
  const [desk, phone, other, hidden] = [window('a'), window('a'), window('b'), window('a', false)];
  const asked = shows.show('a', terminal);
  assert.deepEqual([desk, phone, other, hidden].map(({ got }) => got.length), [1, 1, 0, 0]);
  const { id, ...frame } = desk.got[0]!;
  assert.deepEqual(frame, { type: 'show', chatId: 'a', what: terminal });
  shows.heard(phone, id, 'offered');
  shows.heard(desk, id, 'shown');
  assert.equal(await asked, 'shown');
});

test('where a window only offers it the agent does not say that it is open', async () => {
  const { shows, window } = world();
  const phone = window('a');
  const asked = shows.show('a', terminal);
  shows.heard(phone, phone.got[0]!.id, 'offered');
  assert.equal(await asked, 'offered');
});

test('a window of before that answers nothing, or goes away meanwhile, holds nobody up', async () => {
  const { shows, window } = world();
  const old = window('a');
  assert.equal(await shows.show('a', terminal), 'nobody');
  const asked = shows.show('a', terminal);
  shows.leave(old);
  assert.equal(await asked, 'nobody');
});

test('with nobody there it waits for the first window that comes to the chat, once, and not for long', async () => {
  const { shows, window, pass } = world();
  assert.equal(await shows.show('a', { view: 'changes' }), 'later');
  assert.equal(await shows.show('a', terminal), 'later');
  const back = window('a');
  assert.deepEqual(back.got.map(({ what }) => what), [terminal], 'the last one only');
  shows.look(back);
  assert.equal(back.got.length, 1);

  assert.equal(await shows.show('b', terminal), 'later');
  pass(2 * 60 * 60_000);
  assert.equal(window('b').got.length, 0);
});

test('what is no longer to be seen is not opened later', async () => {
  const { shows, window } = world();
  await shows.show('a', terminal);
  assert.equal(await shows.show('a', terminal, { closed: true }), 'nobody');
  assert.equal(window('a').got.length, 0);
});

test('nothing goes on once it is closed', async () => {
  const { shows, window } = world();
  window('a');
  const asked = shows.show('a', terminal);
  shows.close();
  assert.equal(await asked, 'nobody');
});
