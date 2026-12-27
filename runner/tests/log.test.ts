import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test, type TestContext } from 'node:test';

import type { AgentEvent } from '../../protocol/events.ts';
import { joinGrowth, openLog, readLog, type Line } from '../log.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cindertrack-log-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const newFolder = () => fs.mkdtempSync(path.join(root, 'f-'));
const fileOf = (folder: string) => path.join(folder, 'log.jsonl');

const words = (add: string, itemId = 'w1'): AgentEvent => ({ type: 'words', itemId, who: 'agent', add });
const seqs = (lines: Iterable<Line>) => [...lines].map((line) => ('seq' in line ? line.seq : line));

/** Lets `writeSync` run out of room after so many bytes, in the middle of a line as a real disk does, until `room` is called. */
function smallDisk(t: TestContext, bytes: number) {
  const write = fs.writeSync as (fd: number, data: Buffer, from: number, length: number, at: number) => number;
  let left = bytes;
  t.mock.method(fs, 'writeSync', (fd: number, data: Buffer, from: number, length: number, at: number) => {
    if (left === 0) throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    const written = write(fd, data, from, Math.min(length, left), at);
    left -= written;
    return written;
  });
  return { room: (more: number) => (left = more) };
}

test('numbers go on after opening again', () => {
  const folder = newFolder();
  const first = openLog(folder);
  assert.equal(first.last, 0);
  assert.equal(first.add(words('a')), 1);
  assert.equal(first.add(words('b')), 2);
  first.note({ did: 'c1' });
  first.close();
  const second = openLog(folder);
  assert.equal(second.last, 2);
  assert.equal(second.add(words('c')), 3);
  assert.deepEqual(seqs(second.read(0)), [1, 2, { did: 'c1' }, 3]);
  second.close();
});

test('a half last line is dropped and overwritten', () => {
  const folder = newFolder();
  const log = openLog(folder);
  log.add(words('a'));
  log.add(words('Crème brûlée'));
  log.close();
  const whole = fs.readFileSync(fileOf(folder));
  // Every place a power failure could cut the second line at, also inside a letter.
  const second = whole.indexOf(10) + 1;
  for (let cut = second; cut < whole.length; cut += 1) {
    fs.writeFileSync(fileOf(folder), whole.subarray(0, cut));
    assert.deepEqual(seqs(readLog(folder, 0)), [1], `read with the file cut at ${cut}`);
    const again = openLog(folder);
    assert.equal(again.last, 1);
    assert.equal(again.add(words('x')), 2);
    assert.deepEqual(seqs(again.read(0)), [1, 2]);
    again.close();
  }
});

test('a line that cannot be read is passed over, the rest counts', () => {
  const folder = newFolder();
  const log = openLog(folder);
  log.add(words('a'));
  log.close();
  fs.appendFileSync(fileOf(folder), `${'\0'.repeat(200)}\nnull\n7\n{"seq":3,"at":1,"event":${JSON.stringify(words('c'))}}\n`);
  assert.deepEqual(seqs(readLog(folder, 0)), [1, 3]);
  const again = openLog(folder);
  assert.equal(again.last, 3);
  again.close();
});

test('add returns only after the line is written', () => {
  const folder = newFolder();
  const log = openLog(folder);
  for (let n = 1; n <= 20; n += 1) {
    const seq = log.add(words(`${n}`));
    const lines = fs.readFileSync(fileOf(folder), 'utf8').trimEnd().split('\n');
    assert.equal(JSON.parse(lines.at(-1)!).seq, seq);
  }
  log.close();
});

test('a write error reaches the caller with its code, and the file stays readable', (t) => {
  const folder = newFolder();
  const log = openLog(folder);
  log.add(words('a'));
  const size = fs.statSync(fileOf(folder)).size;
  const disk = smallDisk(t, 30);
  assert.throws(() => log.add(words('does not fit')), { code: 'ENOSPC' });
  assert.equal(log.last, 1);
  assert.equal(fs.statSync(fileOf(folder)).size, size, 'the half line is gone again');
  assert.deepEqual(seqs(log.read(0)), [1]);
  assert.ok(fs.existsSync(path.join(folder, 'reserve')));
  log.makeRoom();
  assert.ok(!fs.existsSync(path.join(folder, 'reserve')), 'what was kept back for the last words is free');
  disk.room(1_000);
  assert.equal(log.add(words('the last words')), 2, 'the number that failed is given again');
  assert.deepEqual(seqs(log.read(0)), [1, 2]);
  log.close();
});

test('a half line that could not be taken away again is overwritten by the next', (t) => {
  const folder = newFolder();
  const log = openLog(folder);
  log.add(words('a'));
  const disk = smallDisk(t, 60);
  t.mock.method(fs, 'ftruncateSync', () => { throw new Error('EIO'); });
  assert.throws(() => log.add(words('does not fit, and is a good deal longer than what comes after it')), { code: 'ENOSPC' });
  disk.room(1_000);
  log.add({ type: 'background', items: [] });
  assert.deepEqual(seqs(log.read(0)), [1, 2]);
  assert.deepEqual(seqs(readLog(folder, 0)), [1, 2]);
  log.close();
});

test('read goes on from where it stood once more is written', () => {
  const folder = newFolder();
  const log = openLog(folder);
  for (let n = 0; n < 5; n += 1) log.add(words('a'));
  log.note({ doing: 'c1' });
  log.add(words('b'));
  const lines = log.read(5);
  assert.deepEqual(seqs({ [Symbol.iterator]: () => lines }), [{ doing: 'c1' }, 6]);
  assert.equal(lines.next().done, true);
  log.note({ did: 'c1', error: { code: 'x', text: 'y' } });
  log.add(words('café 🌧️'));
  assert.deepEqual(lines.next().value, { did: 'c1', error: { code: 'x', text: 'y' } });
  const last = lines.next().value as Extract<Line, { seq: number }>;
  assert.deepEqual([last.seq, last.event], [7, words('café 🌧️')]);
  assert.equal(lines.next().done, true);
  log.close();
});

test('lines longer than what is read at once come back whole', () => {
  const folder = newFolder();
  const log = openLog(folder);
  const long = '€🙂'.repeat(100_000);
  log.add(words(long));
  log.add(words('short'));
  log.add(words(long));
  const texts = [...log.read(0)].map((line) => ('seq' in line && line.event.type === 'words' ? line.event.add : null));
  assert.deepEqual(texts.map((text) => text?.length), [long.length, 5, long.length]);
  assert.ok(texts[0] === long && texts[2] === long);
  log.close();
});

test('read(after) of a 100 MB file does not load it whole', () => {
  const folder = newFolder();
  const code = `
    import fs from 'node:fs';
    import { readLog } from ${JSON.stringify(new URL('../log.ts', import.meta.url).href)};
    const folder = ${JSON.stringify(folder)};
    const out = fs.openSync(folder + '/log.jsonl', 'w');
    const add = 'x'.repeat(2_000);
    let size = 0;
    for (let seq = 1; size < 100 * 1024 * 1024; ) {
      let some = '';
      for (let n = 0; n < 50; n += 1) some += JSON.stringify({ seq: seq++, at: 1, event: { type: 'words', itemId: 'w', who: 'agent', add } }) + '\\n';
      size += fs.writeSync(out, some);
    }
    const before = process.resourceUsage().maxRSS;
    let count = 0, last = 0;
    for (const line of readLog(folder, 1_000)) { count += 1; last = line.seq; }
    console.log(JSON.stringify({ more: (process.resourceUsage().maxRSS - before) / 1024, count, last }));`;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
  fs.rmSync(fileOf(folder), { force: true });
  assert.equal(child.status, 0, child.stderr);
  const { more, count, last } = JSON.parse(child.stdout);
  assert.equal(count, last - 1_000);
  assert.ok(more < 50, `${more} MB more`);
});

test('growing text is joined to one event per 60 ms and item', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const passed: AgentEvent[] = [];
  const { tell, flush } = joinGrowth((event) => passed.push(event));
  tell(words('Hello '));
  tell(words('one', 'w2'));
  tell(words('there '));
  tell({ type: 'thought', itemId: 'w1', add: 'hm' });
  t.mock.timers.tick(59);
  assert.deepEqual(passed, []);
  t.mock.timers.tick(1);
  assert.deepEqual(passed.splice(0), [words('Hello there '), words('one', 'w2'), { type: 'thought', itemId: 'w1', add: 'hm' }]);

  // Anything else goes through at once, and never before what was told earlier.
  tell(words('caf'));
  tell(words('é'));
  tell({ type: 'turn-over', turnId: 't1', how: 'done' });
  assert.deepEqual(passed.splice(0), [words('café'), { type: 'turn-over', turnId: 't1', how: 'done' }]);
  tell(words('a'));
  tell({ type: 'words', itemId: 'w1', who: 'agent', full: 'abc' });
  assert.deepEqual(passed.splice(0), [words('a'), { type: 'words', itemId: 'w1', who: 'agent', full: 'abc' }]);

  // Pieces of an input are joined in the same way, and that it broke off is said at once.
  const piece = (at: number, add: string | null): AgentEvent => ({ type: 'writing', itemId: 'c1', tool: 'surface_put', at, add });
  tell(piece(0, '{"a'));
  tell(piece(3, '":1'));
  tell(piece(6, null));
  assert.deepEqual(passed.splice(0), [piece(0, '{"a":1'), piece(6, null)]);

  tell(words('end'));
  flush();
  assert.deepEqual(passed.splice(0), [words('end')]);
  t.mock.timers.tick(1_000);
  assert.deepEqual(passed, []);
});
