import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import type { Socket } from 'node:net';
import { afterEach, test } from 'node:test';
import { WebSocket } from 'ws';
import { openHouse, says, until, type House, type Reader } from '../../tests/house.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { createShows } from '../../screen/shows.ts';

const houses: House[] = [];
const open = async (...options: Parameters<typeof openHouse>) => {
  const house = await openHouse(...options);
  houses.push(house);
  return house;
};
afterEach(() => houses.splice(0).forEach((house) => house.close()));

const note = (n: number | string): AgentEvent => ({ type: 'said', itemId: `n${n}`, level: 'info', text: `note ${n}` });
/** What the store holds, as `Reader.seen` shows it. */
const stored = (house: House, chatId: string) =>
  house.store.olderRows(chatId, Number.MAX_SAFE_INTEGER, 100_000).items.map(({ lastSeq, ...row }) => row);
const inStep = (house: House, reader: Reader) => () => {
  const cursor = house.ports.cursor(reader.chatId);
  return reader.cursor?.seq === cursor?.seq && reader.cursor?.epoch === cursor?.epoch;
};

test('what changes because somebody is back is told to the very page that brought them', async () => {
  let back = () => {};
  const house = await open({ ports: (ports) => ({ ...ports, isThere: () => back() }) });
  back = () => house.services.news('away');
  const reader = house.connect((await house.pair()).token, 'a');
  await until(() => reader.of('changed').some(({ topics }) => topics.includes('away')));
});

test('hello gives all lists, later only the lines that changed', async () => {
  const house = await open();
  house.addChat('a');
  house.addChat('b');
  const reader = house.connect((await house.pair()).token, 'a');
  await until(() => reader.of('rows').length > 0);
  const [whole] = reader.of('lists');
  assert.deepEqual([whole!.whole, whole!.projects.length, whole!.chats.length, whole!.gone], [true, 1, 2, []]);
  house.store.chats.change('b', { title: 'Another' });
  await until(() => reader.of('lists').length > 1);
  const later = reader.of('lists')[1]!;
  assert.deepEqual([later.whole, later.projects, later.chats.map((chat) => chat.title)], [false, [], ['Another']]);
});

test('a clock that is set back does not hold up the lists', async (t) => {
  const house = await open();
  house.addChat('a');
  const reader = house.connect((await house.pair()).token, 'a');
  await until(() => reader.of('rows').length > 0);
  house.store.chats.change('a', { title: 'Before' });
  await until(() => reader.of('lists').length > 1);
  const now = Date.now;
  t.mock.method(Date, 'now', () => now() - 86_400_000);
  house.store.chats.change('a', { title: 'After' });
  await until(() => reader.of('lists').some(({ chats }) => chats.some(({ title }) => title === 'After')));
});

test('a client away for 100 rows gets 100 rows, for 1,000 a reset with the last page', async () => {
  const house = await open();
  house.addChat('c');
  const { token } = await house.pair();
  house.tell('c', note('first'));
  const cursor = house.ports.cursor('c');
  for (let n = 0; n < 100; n++) house.tell('c', note(n));
  const short = house.connect(token, 'c', cursor);
  await until(inStep(house, short));
  assert.deepEqual(short.of('rows').map(({ reset, items }) => [reset, items.length]), [[false, 100]]);
  for (let n = 100; n < 1000; n++) house.tell('c', note(n));
  const long = house.connect(token, 'c', cursor);
  await until(inStep(house, long));
  assert.deepEqual(long.of('rows').map(({ reset, items }) => [reset, items.length]), [[true, 60]]);
});

test('text that grows is sent as what was added, joined, and at most every 50 ms', async () => {
  const house = await open();
  house.addChat('c');
  const reader = house.connect((await house.pair()).token, 'c');
  house.tell('c', { type: 'turn-began', turnId: 't' }, says('w', 'Hello'));
  await until(() => reader.rows.has('w'));
  const before = reader.frames.length;
  let n = 0;
  while (reader.of('grow').length < 5) {
    house.tell('c', says('w', ` ${n++}`));
    await new Promise((resolve) => setImmediate(resolve));
  }
  await until(inStep(house, reader));
  const times = reader.frameTimes.filter((_, index) => index >= before && reader.frames[index]!.type === 'grow');
  // 50 ms between two sendings; what comes in may be a little closer together.
  assert.ok((times.at(-1)! - times[0]!) / (times.length - 1) > 40, String(times));
  assert.equal(reader.of('rows').length, 1, 'the row was sent whole only once');
  assert.deepEqual(reader.seen(), stored(house, 'c'));
});

test('a grow after a missed one makes the client ask for the row', async () => {
  const house = await open();
  house.addChat('c');
  const { token } = await house.pair();
  const [good, bad] = [house.connect(token, 'c'), house.connect(token, 'c')];
  house.tell('c', { type: 'turn-began', turnId: 't' }, says('w', 'One'));
  await until(() => good.rows.has('w') && bad.rows.has('w'));
  const row = bad.rows.get('w')!;
  bad.rows.set('w', { ...row, body: { ...row.body, text: 'On' } } as typeof row);
  house.tell('c', says('w', ' two'));
  await until(() => bad.asked === 1 && bad.of('rows').length === 2);
  house.tell('c', says('w', ' three'));
  await until(() => inStep(house, bad)() && inStep(house, good)());
  assert.deepEqual(bad.seen(), stored(house, 'c'));
  assert.equal(bad.asked, 1);
  assert.equal(good.of('rows').length, 1, 'the other one was not bothered');
});

test('a chat taken back to an earlier place starts anew for who watches it', async () => {
  const house = await open();
  house.addChat('c');
  const reader = house.connect((await house.pair()).token, 'c');
  for (let n = 0; n < 5; n++) house.tell('c', note(n));
  await until(inStep(house, reader));
  house.store.rewind('c', 'n3');
  await until(inStep(house, reader));
  assert.equal(reader.of('rows').at(-1)!.reset, true);
  assert.deepEqual([...reader.rows.keys()], ['n0', 'n1', 'n2']);
});

test('a chat may be watched before it is there; after unwatch nothing of it comes', async () => {
  const house = await open();
  const reader = house.connect((await house.pair()).token, 'soon');
  await until(() => reader.of('lists').length > 0);
  house.addChat('soon');
  house.tell('soon', note(1));
  await until(() => reader.rows.size === 1);
  reader.send({ type: 'unwatch', chatId: 'soon' });
  reader.send({ type: 'do', id: 'after', action: { type: 'stop', chatId: 'soon' } });
  await until(() => reader.of('did').length > 0);
  house.tell('soon', note(2));
  house.store.chats.change('soon', { title: 'Changed' });
  await until(() => reader.chats.get('soon')?.title === 'Changed');
  assert.equal(reader.rows.size, 1);
});

test('a chat that still gets its rows is shown once it has them, and to nobody who has gone on meanwhile', async () => {
  const ready = Promise.withResolvers<void>();
  const house = await open({ ports: (ports) => ({ ...ports, bring: () => ready.promise }) });
  house.addChat('c');
  const { token } = await house.pair();
  const [stays, goes] = [house.connect(token, 'c'), house.connect(token, 'c')];
  await until(() => [stays, goes].every((reader) => reader.of('lists').length > 0));
  goes.send({ type: 'unwatch', chatId: 'c' });
  const page = house.ask('/api/chats/c/items?before=9', { token });
  for (const reader of [stays, goes]) {
    reader.send({ type: 'do', id: 'after', action: { type: 'stop', chatId: 'c' } });
    await until(() => reader.of('did').length > 0);
    assert.equal(reader.of('rows').length, 0);
  }
  house.tell('c', note(1));
  ready.resolve();
  await until(() => stays.of('rows').length > 0);
  assert.deepEqual([stays.rows.size, (await page).body.items.length, goes.of('rows').length], [1, 1, 0]);
});

test('an act is carried out for this device and answered, with the reason when it could not be', async (t) => {
  const heard: unknown[] = [];
  const house = await open({
    act: async (action, by) => {
      heard.push([action.type, by.name]);
      if (action.type === 'stop') throw Object.assign(new Error('x'), { code: 'nothing-runs', text: 'Nothing runs in this chat.' });
      if (action.type === 'fold') throw new Error('a secret of the server');
    },
  });
  const failed = t.mock.method(console, 'error', () => {});
  const { id, token } = await house.pair('Old name');
  const reader = house.connect(token, 'c');
  await until(() => reader.frames.length > 0);
  await house.ask(`/api/devices/${id}`, { method: 'POST', token, body: { name: 'Mac' } });
  reader.send({ type: 'do', id: '1', action: { type: 'seen', chatId: 'c' } });
  reader.send({ type: 'do', id: '2', action: { type: 'stop', chatId: 'c' } });
  reader.send({ type: 'do', id: '3', action: { type: 'fold', chatId: 'c' } });
  reader.socket.send(JSON.stringify({ type: 'do', id: '4', action: { type: 'of-tomorrow' } }));
  reader.socket.send('{ no json');
  reader.socket.send(JSON.stringify({ type: 'of-tomorrow' }));
  await until(() => reader.of('did').length === 4);
  const answers = Object.fromEntries(reader.of('did').map(({ id, error }) => [id, error?.code]));
  assert.deepEqual(answers, { 1: undefined, 2: 'nothing-runs', 3: 'failed', 4: 'not-understood' });
  assert.deepEqual(heard, [['seen', 'Mac'], ['stop', 'Mac'], ['fold', 'Mac']]);
  assert.equal(failed.mock.callCount(), 1);
  assert.ok(!JSON.stringify(reader.frames).includes('secret'));
});

test('the live line is refused to a foreign page, and to who does not say hello with a good token', async (t) => {
  const house = await open();
  const statusOf = async (headers: Record<string, string>) => {
    const socket = house.live({ headers });
    socket.on('error', () => {});
    const [, response] = await once(socket, 'unexpected-response');
    socket.terminate();
    return response.statusCode;
  };
  assert.equal(await statusOf({ origin: 'https://evil.example' }), 403);
  assert.equal(await statusOf({ origin: 'null' }), 403);
  assert.equal(await statusOf({ host: `evil.example:${house.port}` }), 403);

  const closing = async (first: string | null, headers = {}) => {
    const socket = house.live({ headers });
    const heard: any[] = [];
    socket.on('message', (data) => heard.push(JSON.parse(data.toString())));
    const closed = once(socket, 'close');
    await once(socket, 'open');
    if (first !== null) socket.send(first);
    return { closed, heard };
  };
  const hello = (token: string) => JSON.stringify({ type: 'hello', token, visible: true });
  const { id, token } = await house.pair();
  house.store.devices.remove(id);
  for (const [first, code] of [[hello(''), 4401], [hello('nonsense'), 4401], [hello(token), 4401], ['{"type":"watch","chatId":"c","after":null}', 4400]] as const) {
    const { closed, heard } = await closing(first);
    assert.equal((await closed)[0], code, first);
    assert.deepEqual(heard.map((frame) => frame.type), ['bye']);
  }

  t.mock.timers.enable({ apis: ['setTimeout'] });
  const connected = once(house.http, 'upgrade');
  const { closed } = await closing(null);
  await connected;
  t.mock.timers.tick(5_000);
  assert.equal((await closed)[0], 4408);
});

test('a page is known by its cookie and its proof, and says hello without a token', async () => {
  const house = await open();
  const { cookie, key } = await house.page();
  const socket = new WebSocket(`ws://127.0.0.1:${house.port}/live`, ['cindertrack', await house.proof(key)], { headers: { origin: house.address, cookie } });
  await once(socket, 'open');
  socket.send(JSON.stringify({ type: 'hello', token: '', visible: true }));
  const [data] = await once(socket, 'message');
  assert.equal(JSON.parse(data.toString()).type, 'lists');
  assert.deepEqual(house.door.live.screens().map(({ visible, chatId }) => [visible, chatId]), [[true, null]]);
  socket.send(JSON.stringify({ type: 'visible', visible: false, chatId: 'c' }));
  await until(() => house.door.live.screens()[0]!.visible === false);
  socket.terminate();
  await until(() => house.door.live.screens().length === 0);
});

test('what an agent opens waits for a page that can open it, and no other client takes it away', async () => {
  const shows = createShows({ now: Date.now });
  const house = await open({ ports: (ports) => ({ ...ports, shows }) });
  house.addChat('c');
  const { token } = await house.pair();
  const comes = async (opens?: true) => {
    const frames: { type: string }[] = [];
    const socket = new WebSocket(`ws://127.0.0.1:${house.port}/live`);
    socket.on('message', (data) => frames.push(JSON.parse(data.toString())));
    await once(socket, 'open');
    socket.send(JSON.stringify({ type: 'hello', token, visible: true, opens }));
    socket.send(JSON.stringify({ type: 'visible', visible: true, chatId: 'c' }));
    await until(() => house.door.live.screens().at(-1)?.chatId === 'c');
    return frames;
  };
  const terminal = await comes();
  assert.equal(await shows.show('c', { view: 'changes' }), 'later');
  const page = await comes(true);
  await until(() => page.some(({ type }) => type === 'show'));
  assert.ok(terminal.every(({ type }) => type !== 'show'));
});

test('4 MB that a slow client did not take close its line with a code that says so; the others go on', async () => {
  const house = await open();
  house.addChat('c');
  const { token } = await house.pair();
  const [slow, quick] = [house.connect(token, 'c'), house.connect(token, 'c')];
  house.tell('c', note('begin'));
  await until(() => slow.rows.size === 1 && quick.rows.size === 1);
  slow.socket.pause();
  // 12 MB when packed: three times what may wait, since the system holds some of it too. One by one, so that the quick one is never behind.
  for (let n = 0; n < 40; n++) {
    house.tell('c', { type: 'said', itemId: `big${n}`, level: 'info', text: randomBytes(300_000).toString('base64') });
    await until(inStep(house, quick));
  }
  slow.socket.resume();
  await until(() => slow.closed !== null);
  assert.equal(slow.closed!.code, 4408);
  assert.equal(slow.of('bye')[0]!.error.code, 'too-slow');
  assert.equal(quick.closed, null);
});

test('a line that no longer answers is ended after the next ping', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const house = await open();
  const { token } = await house.pair();
  const greeted = async (socket: ReturnType<House['live']>) => {
    await once(socket, 'open');
    socket.send(JSON.stringify({ type: 'hello', token, visible: false }));
    await once(socket, 'message');
    return socket;
  };
  const [alive, dead] = [await greeted(house.live()), await greeted(house.live({ autoPong: false }))];
  const pinged = [once(alive, 'ping'), once(dead, 'ping')];
  t.mock.timers.tick(30_000);
  await Promise.all(pinged);
  // Its pong was sent before this act, so it is heard before it too.
  alive.send(JSON.stringify({ type: 'do', id: 'x', action: { type: 'stop', chatId: 'c' } }));
  await once(alive, 'message');
  const closed = once(dead, 'close');
  t.mock.timers.tick(30_000);
  await closed;
  assert.equal(alive.readyState, alive.OPEN);
});

test('200 clients at once all end with the same rows', async () => {
  const house = await open();
  house.addChat('c');
  const { token } = await house.pair();
  const readers: Reader[] = [];
  while (readers.length < 200) {
    // macOS keeps no more than 128 connections waiting at a door and drops the rest.
    for (let n = 0; n < 50; n++) readers.push(house.connect(token, 'c'));
    await until(() => readers.every((reader) => reader.socket.readyState === reader.socket.OPEN));
  }
  // Who begins to watch later gets the last page only.
  await until(() => readers.every((reader) => reader.frames.some((frame) => frame.type === 'rows')));
  house.tell('c', { type: 'turn-began', turnId: 't' });
  for (let n = 0; n < 300; n++) {
    house.tell('c', says(`w${n % 20}`, ` ${n}`), ...(n % 7 === 0 ? [note(n)] : []));
    await new Promise((resolve) => setImmediate(resolve));
  }
  await until(() => readers.every((reader) => inStep(house, reader)()));
  const rows = stored(house, 'c');
  assert.ok(rows.length > 50);
  for (const reader of readers) assert.deepEqual(reader.seen(), rows);
});

test('a client that reconnects 50 times while rows change ends with the rows of one that never left', async () => {
  const house = await open();
  house.addChat('c');
  const { token } = await house.pair();
  const steady = house.connect(token, 'c');
  let coming = house.connect(token, 'c');
  house.tell('c', { type: 'turn-began', turnId: 't' });
  let n = 0;
  const seed = Date.now() % 2 ** 31;
  // A small generator, so that a failure can be played again with the seed it names.
  let state = seed;
  const upTo = (most: number) => (state = (state * 48271 + 1) % 2147483647) % most;
  const change = () => {
    n++;
    const act = `a${upTo(20)}`;
    const events: AgentEvent[] = [
      says(`w${upTo(15)}`, ` ${n}`),
      note(n),
      { type: 'act', itemId: act, act: { kind: 'run', command: `echo ${n}` }, state: n % 2 ? 'running' : 'ok' },
    ];
    house.tell('c', events[upTo(3)]!);
  };
  for (let round = 0; round < 50; round++) {
    const enough = coming.frames.length + 1 + upTo(4);
    await until(() => {
      if (inStep(house, coming)()) change();
      return coming.frames.length >= enough;
    });
    const { rows, cursor } = coming;
    coming.socket.terminate();
    for (let missed = upTo(30); missed > 0; missed--) change();
    coming = house.connect(token, 'c', cursor);
    coming.rows = rows;
  }
  await until(() => inStep(house, steady)() && inStep(house, coming)());
  const rows = stored(house, 'c');
  assert.deepEqual(steady.seen(), rows, `seed ${seed}`);
  // It may have been away for more than 200 rows: then it has the last page, and asks for older ones when somebody scrolls.
  assert.deepEqual(coming.seen(), rows.slice(-coming.rows.size), `seed ${seed}`);
});

const day = 24 * 60 * 60_000;
/** Chats as they gather over years: a third of them archived, most of them with a goal that is over. */
function fillHouse(house: House, count: number): void {
  const options = { model: 'claude-opus-5-6', effort: 'high', permission: 'edits', fast: false } as const;
  house.store.inOne(() => {
    for (let n = 0; n < count; n++) {
      const at = Date.now() - 2 * day - n * 60_000;
      house.store.chats.add({
        id: `c${n}`, projectId: 'p', title: `Fix the broken file path when a file is opened from chat number ${n}`, adapter: 'claude', options, folder: '/Users/somebody/.cindertrack/worktrees/project-fix-the-broken-file-path-x7k2',
        branch: 'goal/fix-the-broken-file-path-x7k2', cutFrom: 'main', createdAt: at, changedAt: at, context: { used: 123_456, size: 1_000_000 }, archivedAt: n % 3 === 2 ? at : null,
      });
    }
  });
}
type ListsFrame = ReturnType<Reader['of']>[number] & { type: 'lists' };
const bytesOf = (frames: unknown[]) => frames.reduce((sum: number, frame) => sum + JSON.stringify(frame).length, 0);
const idsIn = (frame: ListsFrame) => frame.chats.map(({ id }) => id);

test('9,000 chats: a page is told who waits, works, is marked and was last, in a few frames of under 100 KB', async () => {
  const house = await open();
  fillHouse(house, 9_000);
  house.store.chats.change('c8005', { pinned: true });
  house.store.chats.change('c8001', { state: 'asking' } as object);
  house.store.chats.change('c8007', { unread: true });
  house.store.chats.change('c8004', { warmUntil: Date.now() + day });
  house.addChat('helper', { parentChatId: 'c8001', createdAt: 1 });
  house.addChat('working-helper', { parentChatId: 'c8008', createdAt: 1, state: 'working' });
  const reader = house.connect((await house.pair()).token, 'c0');
  await until(() => reader.of('rows').length > 0);
  // 1 Mbit/s carries 375 KB in three seconds, and the page itself has to come as well.
  assert.ok(bytesOf(reader.frames) < 100_000 && reader.frames.length <= 3, `${bytesOf(reader.frames)} bytes in ${reader.frames.length} frames`);
  const [first] = reader.of('lists');
  assert.deepEqual([first!.whole, first!.projects.length], [true, 1]);
  const ids = idsIn(first!);
  for (const id of ['c8005', 'c8001', 'helper', 'c8007', 'c8004', 'working-helper', 'c8008', 'c0', 'c1', 'c15']) assert.ok(ids.includes(id), id);
  assert.ok(first!.chats.every(({ archivedAt }) => archivedAt === null));
});

test('the first lists go packed over the line; what an agent writes does not wait for that', async () => {
  const house = await open();
  fillHouse(house, 200);
  const reader = house.connect((await house.pair()).token, 'c0');
  let line!: Socket;
  reader.socket.once('upgrade', ({ socket }) => (line = socket));
  await until(() => reader.of('rows').length > 0);
  const [before, plain] = [line.bytesRead, bytesOf(reader.frames)];
  assert.ok(plain > 50_000 && before < plain / 3, `${before} bytes for ${plain}`);
  const frames = reader.frames.length;
  house.tell('c0', { type: 'words', itemId: 'w', who: 'agent', full: 'x'.repeat(5_000) });
  await until(() => reader.rows.has('w'));
  assert.ok(line.bytesRead - before >= bytesOf(reader.frames.slice(frames)), 'a small frame is sent as it is');
});

test('older and archived chats come in parts when they are asked for, none twice in a part and none left out', async () => {
  const house = await open();
  fillHouse(house, 600);
  const reader = house.connect((await house.pair()).token, 'c0');
  await until(() => reader.of('lists').length > 0);
  const [first] = reader.of('lists');
  for (const [of, count] of [['chats', 400], ['away', 200]] as const) {
    const seen = new Set(of === 'chats' ? idsIn(first!) : []);
    let after = of === 'chats' ? first!.next! : null;
    do {
      const told = reader.of('lists').length;
      reader.send({ type: 'older', of, projectId: null, after });
      await until(() => reader.of('lists').length > told);
      const part = reader.of('lists').at(-1)!;
      assert.ok(bytesOf([part]) < 100_000);
      for (const id of idsIn(part)) seen.add(id);
      assert.deepEqual([part.whole, part.older!.of], [false, of]);
      after = part.older!.next;
    } while (after);
    assert.equal(seen.size, count, of);
  }
  assert.deepEqual(idsIn(reader.of('lists').at(-1)!).filter((id) => first!.chats.some((chat) => chat.id === id)), []);
});

test('lines asked for by name come with what stands around them; what is not there is said', async () => {
  const house = await open();
  fillHouse(house, 300);
  house.addChat('h1', { parentChatId: 'c290' });
  const reader = house.connect((await house.pair()).token, 'c0');
  await until(() => reader.of('lists').length > 0);
  reader.send({ type: 'lines', chats: ['h1', 'nothing'], goals: ['no-goal'] });
  await until(() => reader.of('lists').length > 1);
  const answer = reader.of('lists')[1]!;
  assert.deepEqual([idsIn(answer).sort(), answer.gone], [['c290', 'h1'], ['nothing', 'no-goal']]);
});

test('coming back a page is told only what changed since; a core that began anew tells it the beginning', async () => {
  const house = await open();
  fillHouse(house, 600);
  const { token } = await house.pair();
  const back = async (known?: { run: string; rev: number }) => {
    const socket = house.live();
    await once(socket, 'open');
    socket.send(JSON.stringify({ type: 'hello', token, visible: true, known }));
    const [data] = await once(socket, 'message');
    socket.terminate();
    return JSON.parse(data.toString()) as ListsFrame;
  };
  const first = await back();
  house.store.chats.change('c500', { title: 'While away' });
  house.store.projects.add({ id: 'q', name: 'Q', path: '/q', missing: false });
  const second = await back(first.stand);
  assert.deepEqual([second.whole, idsIn(second), second.projects.map(({ id }) => id)], [false, ['c500'], ['q']]);
  assert.deepEqual(idsIn(await back(second.stand)), []);
  assert.equal((await back({ run: 'another', rev: 5 })).whole, true);
  house.store.inOne(() => { for (let n = 0; n < 400; n++) house.store.chats.change(`c${n}`, { unread: true }); });
  assert.equal((await back(second.stand)).whole, true, 'too much has changed to be told one by one');
});

test('a frame larger than what may wait does not close the line of who is still taking it', async () => {
  const house = await open();
  house.addChat('big');
  house.addChat('b');
  const { token } = await house.pair();
  const [reader, other] = [house.connect(token, 'b'), house.connect(token, 'b')];
  await until(() => reader.of('rows').length > 0 && other.of('rows').length > 0);
  reader.socket.pause();
  house.store.drafts.set('big', { text: 'x'.repeat(6 * 1024 * 1024), files: [], at: 1 });
  await until(() => Boolean(other.chats.get('big')?.draft));
  for (let n = 0; n < 5; n++) {
    house.store.chats.change('b', { title: `n${n}` });
    await until(() => other.chats.get('b')?.title === `n${n}`);
  }
  reader.socket.resume();
  await until(() => reader.chats.get('b')?.title === 'n4' && reader.chats.get('big')?.draft?.text.length === 6 * 1024 * 1024);
  assert.equal(reader.closed, null);
});
