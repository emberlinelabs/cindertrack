import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import path from 'node:path';
import { after, afterEach, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { signal } from '../../../adapters/processes.ts';
import type { ShellLine, ShellPlace } from '../../../protocol/shells.ts';
import { Pipe, socketIn } from '../../../shells/socket.ts';
import { openHouse, until, type House } from '../../tests/house.ts';
import { createShells } from '../shells.ts';
import { endShells, newHome, noteOf, Window } from './help.ts';

const home = newHome();
let house: House;
let token: string;
let deviceId: string;

before(async () => {
  house = await openHouse();
  ({ token, id: deviceId } = await house.pair());
  for (const name of ['one', 'two', 'three']) {
    const where = path.join(home, name);
    mkdirSync(where);
    house.store.projects.add({ id: name, name, path: where, missing: false });
  }
});
afterEach(async () => {
  await Promise.all((await list()).map(({ id }) => close(id)));
});
after(() => {
  // First, because its number stands in the folder that goes with the house.
  endShells(house.folder);
  house.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

async function open(wish: object = {}): Promise<ShellLine> {
  const { status, body } = await house.ask('/api/shells', { method: 'POST', token, body: { projectId: 'one', ...wish } });
  assert.equal(status, 200, JSON.stringify(body));
  return body;
}
const window = (id: string, after?: ShellPlace | null, size?: { cols: number; rows: number }) => new Window(house.address, token, id, after, size);
const list = async (): Promise<ShellLine[]> => (await house.ask('/api/shells', { token })).body;
const lineOf = async (id: string) => (await list()).find((line) => line.id === id);
const close = (id: string, force = true) => house.ask(`/api/shells/${id}${force ? '?force=1' : ''}`, { method: 'DELETE', token });
/** Asks until it is so. */
async function untilLine(id: string, holds: (line: ShellLine) => boolean): Promise<ShellLine> {
  for (const giveUp = performance.now() + 20_000; ; ) {
    const line = await lineOf(id);
    if (line && holds(line)) return line;
    assert.ok(performance.now() < giveUp, `never: ${holds} but ${JSON.stringify(line)}`);
  }
}

test('without a shell no process is started, not even to say that there is none', async () => {
  assert.deepEqual(await list(), []);
  assert.equal((await close('abcdefghijkl')).status, 404);
  assert.equal(existsSync(path.join(house.folder, 'shells')), false);
});

test('a login shell in the folder of the project, with nothing of what the core was started with; the files are only the owner\'s', async () => {
  const { id, name, folder } = await open({ line: 'pwd; env | sort; echo do""ne' });
  assert.equal(name, 'Shell');
  const seen = window(id);
  await seen.shows('done');
  assert.match(seen.text, new RegExp(`\\n${folder}\\r`));
  assert.match(seen.text, /\nTERM=xterm-256color\r/);
  assert.match(seen.text, /\nCOLORTERM=truecolor\r/);
  assert.match(seen.text, /\nLANG=.*UTF-8\r/);
  assert.doesNotMatch(seen.text, /CLAUDECODE|TERM_PROGRAM|TERM_SESSION_ID|npm_|NODE_/);
  const shells = path.join(house.folder, 'shells');
  assert.equal(statSync(shells).mode & 0o777, 0o700);
  await until(() => readdirSync(shells).some((file) => file.endsWith('.past')));
  for (const file of readdirSync(shells)) assert.equal(statSync(path.join(shells, file)).mode & 0o777, 0o600, file);
  await close(id);
  assert.equal(seen.last('bye')?.error.code, 'closed');
});

test('who does not know the token hears nothing from the socket', async () => {
  const { id } = await open();
  const socket = createConnection(socketIn(path.join(house.folder, 'shells')));
  const pipe = new Pipe(socket);
  const heard: unknown[] = [];
  let gone = false;
  pipe.hear = (said) => heard.push(said);
  pipe.gone = () => (gone = true);
  pipe.tell({ token: 'x'.repeat(43), window: id });
  await until(() => gone);
  assert.deepEqual(heard, []);
  await close(id);
});

test('a line needs a device that is signed in, and ends when it is signed out', async () => {
  const { id } = await open();
  const stranger = new Window(house.address, 'wrong', id);
  await until(() => stranger.closed !== null);
  assert.equal(stranger.closed, 4401);
  const foreign = new WebSocket(`${house.address.replace('http', 'ws')}/shells/${id}`, { origin: 'https://evil.example' });
  const status = await new Promise((resolve) => foreign.on('unexpected-response', (_, response) => resolve(response.statusCode)));
  assert.equal(status, 403);
  const other = await house.pair('Phone');
  const phone = new Window(house.address, other.token, id);
  await phone.joined();
  await house.ask(`/api/devices/${other.id}`, { method: 'DELETE', token });
  await until(() => phone.closed !== null);
  assert.equal(phone.closed, 4401);
  assert.notEqual(other.id, deviceId);
  await close(id);
});

test('a line is typed only as one line; a folder that is gone is said in words', async () => {
  for (const line of ['a\nb', 'a\rb', 'a\x1bb', 'a\u202eb'])
    assert.equal((await house.ask('/api/shells', { method: 'POST', token, body: { projectId: 'one', line } })).body.error.code, 'bad-line');
  const where = path.join(home, 'gone');
  house.store.projects.add({ id: 'gone', name: 'gone', path: where, missing: false });
  const { status, body } = await house.ask('/api/shells', { method: 'POST', token, body: { projectId: 'gone' } });
  assert.equal(status, 404);
  assert.match(body.error.text, new RegExp(where));
  assert.equal((await house.ask('/api/shells', { method: 'POST', token, body: { projectId: 'nobody' } })).status, 404);
});

test('letters cut in two at any place come out whole, for a new window and for one that comes back', async () => {
  const letters = 'Café crème, né 🎄 👩‍👩‍👧 over';
  const { id } = await open();
  // More than is kept.
  writeFileSync(path.join(home, 'one/letters'), `${letters}\n`.repeat(60_000));
  const first = window(id);
  await first.joined();
  first.type('cat letters; echo en""d\r');
  await first.shows('\nend');
  assert.ok(!first.text.includes('\ufffd'));
  assert.equal(first.text.split(`\n${letters}\r`).length > 59_000, true);

  const second = window(id);
  const { at, now, reset } = await second.joined();
  await until(() => second.place!.at >= now);
  assert.equal(reset, true);
  assert.ok(at > 0 && now - at <= 2 * 1024 * 1024 && now - at > 2_000_000, `${at} ${now}`);
  assert.ok(second.text.startsWith(letters), second.text.slice(0, 60));
  await until(() => first.place!.at >= now);
  // The prompt after it may have come by now, or not.
  const whole = Buffer.concat(first.bytes).subarray(0, now - first.place!.at || undefined);
  for (const back of [1, 2, 3, 5, 100_001]) {
    const third = window(id, { run: second.place!.run, at: now - back });
    assert.equal((await third.joined()).reset, false);
    await until(() => third.length >= back);
    assert.ok(Buffer.concat(third.bytes).subarray(0, back).equals(whole.subarray(-back)), String(back));
    await third.leave();
  }
  await close(id);
});

test('a shell that ends by itself says so with its code, also to who comes later, and another can start in its place', async () => {
  const { id } = await open();
  const seen = window(id);
  await seen.joined();
  seen.type('echo before; exit 7\r');
  await until(() => seen.last('state')?.state === 'ended');
  assert.deepEqual(seen.last('state'), { type: 'state', state: 'ended', exitCode: 7 });
  await seen.leave();
  const later = window(id);
  await later.shows('before');
  assert.equal(later.last('state')?.exitCode, 7);
  later.type('echo nobody\r');

  assert.equal((await house.ask(`/api/shells/${id}/again`, { method: 'POST', token })).status, 200);
  await until(() => later.last('state')?.state === 'running');
  later.type('echo aga""in\r');
  await later.shows('\nagain');
  assert.doesNotMatch(later.text, /nobody/);
  assert.equal((await house.ask(`/api/shells/${id}/again`, { method: 'POST', token })).status, 409);
  await close(id);
});

test('the list tells what runs, what nobody has seen, the name and the title, at once', async () => {
  const lists = new WebSocket(`${house.address.replace('http', 'ws')}/shells`);
  let known: ShellLine[] = [];
  lists.on('open', () => lists.send(JSON.stringify({ type: 'join', token, after: null })));
  lists.on('message', (data) => (known = JSON.parse(data.toString()).shells));
  const { id } = await open();
  const now = () => known.find((line) => line.id === id);
  await until(() => now() !== undefined);
  const seen = window(id);
  await seen.shows('> ');
  await until(() => now()?.unseen === false);
  seen.type("printf '\\033]2;né\\007'; sleep 1000\r");
  await until(() => now()?.program === 'sleep');
  assert.equal(now()?.title, 'né');
  const refused = await close(id, false);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error.text, /^sleep /);
  await seen.leave();
  await house.ask(`/api/shells/${id}`, { method: 'POST', token, body: { name: '  dev\nserver ' } });
  await until(() => now()?.name === 'dev server');
  assert.equal((await house.ask(`/api/shells/${id}`, { method: 'POST', token, body: { name: ' ' } })).status, 400);
  const again = window(id);
  await again.joined();
  again.type('\x03(sleep 0.3; echo la""ter) &\r');
  await again.shows('\r');
  await again.leave();
  await until(() => now()?.unseen === true);
  await close(id);
  await until(() => now() === undefined);
  lists.close();
});

test('a program that begins long after the last output, without a word of its own, is told too', async () => {
  // `read` belongs to the shell itself: for a second nothing is printed and nothing else runs.
  const { id } = await open({ line: 'read -t 1; sleep 1000' });
  await untilLine(id, (line) => line.program === 'sleep');
});

test('the size is that of the window in use, and a full-screen program draws anew for who comes back', async () => {
  writeFileSync(path.join(home, 'one/long'), Array.from({ length: 200 }, (_, n) => `row ${n} of the file`).join('\n'));
  const { id } = await open();
  const desk = window(id, null, { cols: 100, rows: 30 });
  await until(() => desk.last('size')?.cols === 100);
  const phone = window(id, null, { cols: 40, rows: 20 });
  await phone.joined();
  assert.deepEqual(phone.last('size'), { type: 'size', cols: 100, rows: 30, leads: false });
  phone.say({ type: 'use' });
  await until(() => desk.last('size')?.cols === 40 && !desk.last('size')!.leads);
  await until(() => phone.last('size')!.leads);
  // Leaving the focus is no use.
  desk.type('\x1b[O');
  desk.type('\x15stty size\r');
  await desk.shows('30 100');
  await until(() => !phone.last('size')!.leads);
  await phone.leave();

  for (const [program, quit] of [['vim -u NONE long', ':q!\r'], ['less long', 'q']] as const) {
    desk.type(`${program}\r`);
    await untilLine(id, (line) => line.program === program.split(' ')[0]);
    await desk.shows('\x1b[?1049h');
    const back = window(id, null, { cols: 100, rows: 30 });
    const { now, at } = await back.joined();
    const drawnAnew = () => Buffer.concat(back.bytes).subarray(now - at).toString();
    await until(() => Array.from({ length: 28 }, (_, n) => `row ${n} of`).every((row) => drawnAnew().includes(row)));
    desk.type(quit);
    await untilLine(id, (line) => line.program === null);
    await back.leave();
    desk.bytes = [];
  }
  await close(id);
});

test('after a restart of the core the window that led leads again, unless another was used since', async () => {
  const { id } = await open();
  const led = () => new Window(house.address, token, id, null, { cols: 100, rows: 30 }, true);
  const phone = window(id, null, { cols: 40, rows: 20 });
  await until(() => phone.last('size')?.cols === 40);
  const desk = led();
  await until(() => phone.last('size')?.cols === 100 && !phone.last('size')!.leads);
  await desk.leave();
  phone.say({ type: 'use' });
  await until(() => phone.last('size')!.leads);
  const again = led();
  await again.joined();
  assert.deepEqual(again.last('size'), { type: 'size', cols: 40, rows: 20, leads: false });
});

test('5,000 lines pasted arrive whole and in order, also in a program that does not read them yet', async () => {
  const { id } = await open();
  const seen = window(id);
  await seen.joined();
  const text = Array.from({ length: 5000 }, (_, n) => `línea ${n} of the paste`).join('\r');
  seen.type('stty -echo; echo rea""dy; sleep 1; cat > pasted; echo do""ne\r');
  await seen.shows('\nready');
  for (let from = 0, bytes = Buffer.from(`${text}\r\x04`); from < bytes.length; from += 64 * 1024) seen.socket.send(bytes.subarray(from, from + 64 * 1024));
  await seen.shows('\ndone');
  assert.equal(readFileSync(path.join(home, 'one/pasted'), 'utf8'), `${text.replaceAll('\r', '\n')}\n`);
  await close(id);
});

test('twenty shells at once keep their output apart; the ninth of a project is refused', async () => {
  const opened = await Promise.all(Array.from({ length: 20 }, (_, n) => open({ projectId: ['one', 'two', 'three'][n >> 3], line: `echo is""-${n}-; seq 1 2000 | tail -1` })));
  assert.deepEqual(opened.slice(0, 3).map(({ name }) => name), ['Shell', 'Shell 2', 'Shell 3']);
  const ninth = await house.ask('/api/shells', { method: 'POST', token, body: { projectId: 'one' } });
  assert.equal(ninth.status, 409);
  assert.equal(ninth.body.error.code, 'too-many');
  await Promise.all(
    opened.map(async ({ id }, n) => {
      const seen = window(id);
      await seen.shows(`\nis-${n}-\r`);
      await seen.shows('\n2000\r');
      assert.equal(seen.text.match(/\nis-\d+-/g)?.length, 1);
    }),
  );
  await Promise.all(opened.map(({ id }) => close(id)));
  assert.deepEqual(await list(), []);
});

test('while the core presses keys itself, those of the person wait; a question in between gets only the new ones', async () => {
  const { shells } = house;
  const { id } = await shells.openBeside({ chatId: 'c', projectId: 'one', folder: path.join(home, 'one'), name: 'Its program', run: { program: '/bin/sh', words: ['-c', 'stty -echo; echo ready; exec cat'], environment: { PATH: process.env.PATH! } } });
  const seen = window(id);
  await seen.shows('ready');
  await shells.holdKeys(id, 'back');
  seen.type('before\r');
  // The answer to this comes after the keys have arrived.
  seen.say({ type: 'size', cols: 81, rows: 24 });
  await until(() => seen.last('size')?.cols === 81);
  await shells.press(id, 'ours\r');
  await seen.shows('ours');
  await shells.holdKeys(id, 'aside');
  seen.type('answer\r');
  await seen.shows('answer');
  assert.doesNotMatch(seen.text, /before/);
  await shells.holdKeys(id, 'go');
  await seen.shows('before');
  assert.match(seen.text, /ours\s+answer\s+before/);
});

test('an agent reads nothing until the person switches it on, and then plain text', async () => {
  const { id } = await open({ line: "printf '\\033[31mre\\033[0md\\n'" });
  await window(id).shows('\x1b[0md\r\n');
  await assert.rejects(house.shells.textForAgent(id), { code: 'switched-off' });
  house.store.settings.set('all', 'agents-read-shells', true);
  assert.match(await house.shells.textForAgent(id), /\nred\n/);
  await close(id);
});

test('a window that draws nothing holds the program only for a while, and is shut out', async () => {
  const { id } = await open();
  const awake = window(id);
  const asleep = window(id);
  await Promise.all([awake.joined(), asleep.joined()]);
  asleep.draws = false;
  awake.type('yes $(seq 1 30) | head -c 3000000; echo; echo do""ne\r');
  await awake.shows('\ndone');
  await until(() => asleep.closed !== null);
  assert.equal(asleep.closed, 4408);
  assert.ok(asleep.length < 1024 * 1024, String(asleep.length));
  // Ctrl+C is heard in the middle of a flood.
  awake.bytes = [];
  awake.type('yes\r');
  await awake.shows('y\r\ny\r\ny');
  awake.type('\x03');
  awake.type('echo qui""et\r');
  await awake.shows('\nquiet');
  await close(id);
});

test('when the process that keeps them is killed, the shells are lost by name, with what they had printed, and can start again', async () => {
  const { id, folder } = await open({ name: 'server' });
  const seen = window(id);
  await seen.joined();
  seen.type('echo ke""pt; sleep 1000\r');
  await seen.shows('\nkept');
  const past = path.join(house.folder, 'shells', `${id}.past`);
  await until(() => existsSync(past) && readFileSync(past, 'utf8').includes('\nkept'));
  process.kill(noteOf(house.folder).pid, 'SIGKILL');
  await until(() => seen.closed !== null);
  assert.equal(seen.closed, 1012);
  const lost = await untilLine(id, (line) => line.state === 'lost');
  assert.deepEqual([lost.name, lost.folder, lost.program], ['server', folder, null]);
  const later = window(id, seen.place);
  assert.equal((await later.joined()).reset, true, 'its places mean nothing any more');
  await later.shows('\nkept');
  await house.ask(`/api/shells/${id}/again`, { method: 'POST', token });
  later.type('echo ba""ck\r');
  await later.shows('\nback');
  await close(id);
});

test('without a core nobody stays for shells that have ended; the next one shows them with what they printed', async () => {
  const own = path.join(home, 'own');
  mkdirSync(own);
  const first = createShells({ home: own, folderOf: () => null });
  const { id } = await first.open({ projectId: null, line: 'exit 4' });
  const { pid } = noteOf(own);
  let last: ShellLine[] = [];
  first.onList((shells) => (last = shells));
  await until(() => last[0]?.state === 'ended');
  first.leave();
  await until(() => !signal(pid, 0));
  const second = createShells({ home: own, folderOf: () => null });
  const [line] = await second.list();
  assert.deepEqual([line!.id, line!.state, line!.exitCode], [id, 'ended', 4]);
  await second.close(id, true);
  second.leave();
});

test('with the last shell the process goes and leaves nothing', async () => {
  const { id } = await open();
  const { pid } = noteOf(house.folder);
  await close(id);
  await until(() => {
    try {
      return !process.kill(pid, 0);
    } catch {
      return true;
    }
  });
  assert.deepEqual(readdirSync(path.join(house.folder, 'shells')), ['log']);
  assert.equal(readFileSync(path.join(house.folder, 'shells/log'), 'utf8'), '');
});

test('one that is just going while the next is started leaves nobody without shells', async (t) => {
  const own = newHome();
  t.after(() => (endShells(own), rmSync(own, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
  mkdirSync(path.join(own, 'shells'), { mode: 0o700 });
  // It is still there when the new one looks, which gives way, and gone right after.
  const going = createServer((socket) => (socket.destroy(), going.close()));
  await new Promise<void>((resolve) => going.listen(socketIn(path.join(own, 'shells')), resolve));
  const shells = createShells({ home: own, folderOf: () => own });
  const { state } = await shells.open({ projectId: null });
  assert.equal(state, 'running');
  shells.leave();
});
