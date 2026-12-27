// How fast `ct` is and what it costs, in about a minute: `cargo build --release` in tui/, then `node tui/tests/speed.ts`. It runs against the made-up core of
// `world.ts`, in a terminal of its own whose bytes are only counted, so what is measured is `ct` and the line.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node-pty';
import type { Item } from '../../protocol/items.ts';
import type { ChatLine, ServerFrame } from '../../protocol/wire.ts';
import { startsNothing } from './screen.ts';
import { openWorld, rowsOf } from './world.ts';

const program = process.env.CT ?? path.join(import.meta.dirname, '../target/release/ct');
const home = mkdtempSync(path.join(tmpdir(), 'ct-speed-'));
const pause = (length: number) => new Promise((resolve) => setTimeout(resolve, length));
const now = () => performance.now();
const middle = (some: number[]) => some.toSorted((a, b) => a - b)[some.length >> 1]!;
const worst = (some: number[]) => Math.max(...some);
const most95 = (some: number[]) => some.toSorted((a, b) => a - b)[Math.floor(some.length * 0.95)]!;
const ms = (value: number) => `${value.toFixed(1)} ms`;

function open(cols = 120, rows = 40) {
  const from = now();
  const its = spawn(program, [], { cols, rows, name: 'xterm-256color', cwd: home, env: { PATH: process.env.PATH!, HOME: home, CINDERTRACK_HOME: home, TERM: 'xterm-256color', COLORTERM: 'truecolor', LANG: 'vi_VN.UTF-8', ...startsNothing } });
  let [bytes, frames, text] = [0, 0, ''];
  let heard: ((data: string) => void) | null = null;
  its.onData((data) => {
    bytes += data.length;
    frames += data.split('\x1b[?2026l').length - 1;
    text = (text + data).slice(-60_000);
    heard?.(data);
  });
  const until = (what: RegExp, since = '') => new Promise<number>((done, no) => {
    if (since === '' && what.test(text)) return done(now());
    const giveUp = setTimeout(() => no(new Error(`never came: ${what}`)), 15_000);
    let seen = '';
    heard = (data) => { seen += data; if (what.test(seen)) { heard = null; clearTimeout(giveUp); done(now()); } };
  });
  return {
    its, from, until,
    /** From a key to the picture that has it. */
    async key(key: string, what: RegExp = /\x1b\[\?2026l/): Promise<number> { const at = now(); const seen = until(what, 'new'); its.write(key); return (await seen) - at; },
    count: () => ({ bytes, frames }),
    // In hundredths of a second, as the system counts it.
    cpu: () => { const [minutes, seconds] = execFileSync('ps', ['-o', 'cputime=', '-p', String(its.pid)], { encoding: 'utf8' }).trim().split(':'); return (Number(minutes) * 60 + Number(seconds)) * 1000; },
    memory: () => Number(execFileSync('ps', ['-o', 'rss=', '-p', String(its.pid)], { encoding: 'utf8' })) / 1024,
    async close() { const over = new Promise<void>((done) => its.onExit(() => done())); its.kill('SIGTERM'); await over; },
  };
}

const long = (count: number) => (): Item[] => rowsOf(...Array.from({ length: Math.floor(count / 5) }, (_, at): Parameters<typeof rowsOf> => {
  const ago = (count - at) / 10;
  return [
    [ago, 'words', { who: 'person', text: `Step ${at + 1}: measure it again and tell me`, files: [] }],
    [ago, 'turn', { woken: false, endedAt: Date.now() - ago * 60_000 + 3000, how: 'done', model: 'Opus 5.6', used: { input: 1, cacheRead: 1, cacheWritten: 1, output: 1 } }],
    [ago, 'act', { act: { kind: 'run', command: `npm test -- part-${at + 1}` }, state: 'ok', endedAt: Date.now() - ago * 60_000 + 2000, output: { text: '49 passed\n'.repeat(20) } }],
    [ago, 'words', { who: 'agent', text: `Part **${at + 1}** is done, see \`src/part-${at + 1}.ts\`:\n\n\`\`\`ts\nexport const part = ${at + 1};\n\`\`\`\n\n| Run | Time |\n|---|---|\n| 1 | ${at} ms |`, files: [] }],
    [ago, 'said', { level: 'info', text: `Last line of part ${at + 1}` }],
  ];
}).flat());
const live = (): Item[] => rowsOf(
  [1, 'words', { who: 'person', text: 'Write a very long one', files: [] }], [1, 'turn', { woken: false, endedAt: null, how: 'running', model: 'Opus 5.6', used: { input: 1, cacheRead: 1, cacheWritten: 1, output: 1 } }], [1, 'words', { who: 'agent', text: '', files: [] }],
);
let template!: ChatLine;
const chatOf = (id: string, title: string): ChatLine => ({ ...template, id, title, changedAt: Date.now() });
const resting = (line: ChatLine): ChatLine => ({ ...line, state: 'resting', doing: null, since: null, background: [] });

const report: [name: string, wanted: string, found: string, isGood: boolean][] = [];
const say = (name: string, wanted: string, found: string, isGood: boolean) => { report.push([name, wanted, found, isGood]); console.log(`${isGood ? 'ok  ' : 'NOT '} ${name.padEnd(46)} ${wanted.padEnd(12)} ${found}`); };

const size = statSync(program).size / 1e6;
say('the program', '< 12 MB', `${size.toFixed(1)} MB`, size < 12);

// The start, with what was kept of the last time.
{
  const world = await openWorld(home);
  const first = open();
  template = resting(world.chats[0]!);
  await first.until(/Opus 5\.6/);
  await first.close();
  world.close();
}
const names = Array.from({ length: 9 }, (_, at) => `more${at}`);
const rows = { smooth: live, node: long(10_000), pounds: long(60), ...Object.fromEntries(names.map((name) => [name, long(500)])) };
const told: ChatLine[] = [];
const world = await openWorld(home, { rows, only: resting, more: told });
const [pictures, lives]: [number[], number[]] = [[], []];
for (let i = 0; i < 9; i++) {
  // A chat no picture that was kept can know of: once it stands there, the core has spoken.
  // Another letter each time, for only cells that are others are drawn.
  const title = 'ABCDEFGHI'[i]!.repeat(14);
  told.splice(0, 1, chatOf(`new${i}`, title));
  const ct = open();
  pictures.push((await ct.until(/Find notes by tag[^]*\x1b\[\?2026l/)) - ct.from);
  lives.push((await ct.until(new RegExp(title))) - ct.from);
  await ct.close();
}
say('first picture of the last list', '< 30 ms', `${ms(middle(pictures))}, worst ${ms(worst(pictures))}`, middle(pictures) < 30);
say('live', '< 150 ms', `${ms(middle(lives))}, worst ${ms(worst(lives))}`, middle(lives) < 150);

const ct = open();
await ct.until(/Opus 5\.6|Default/);
const goTo = async (words: string, what: RegExp): Promise<number> => {
  await ct.key('\x0b');
  ct.its.write(words);
  await pause(250);
  return ct.key('\r', what);
};

// Asleep: nothing is at work, and nobody does anything.
await pause(500);
{
  const [before, cpu] = [ct.count(), ct.cpu()];
  await pause(8000);
  const after = ct.count();
  const spent = ct.cpu() - cpu;
  say('asleep for 8 s', 'nothing', `${after.bytes - before.bytes} bytes, ${after.frames - before.frames} pictures, ${spent} ms of a core`, after.bytes === before.bytes && spent <= 10);
}

const few = await goTo('pounds', /part 12/);
const many = await goTo('Node 26', /part 2000/);
say('a chat of 10,000 rows opens as one of 60', 'the same', `${ms(many)} and ${ms(few)}`, many < few + 15);
{
  // As fast as a wheel turns, 60 a second, far up into what has to be asked for.
  ct.its.write('\x1b[5~');
  await pause(300);
  const times: number[] = [];
  for (let i = 0; i < 240; i++) {
    const at = now();
    times.push(await ct.key('\x1b[<64;60;20M\x1b[<64;60;20M'));
    await pause(Math.max(0, 16 - (now() - at)));
  }
  say('scrolled in it, 240 steps', '< 16 ms', `95 of 100 within ${ms(most95(times))}, worst ${ms(worst(times))}`, most95(times) < 16);
}

const typed = async (): Promise<number[]> => {
  const times: number[] = [];
  for (let i = 0; i < 60; i++) { times.push(await ct.key('abcdefghij'[i % 10]!, /[a-j]/)); await pause(20 + (i % 7)); }
  return times;
};
await goTo('smoother', /Write a very long one/);
{
  const times = await typed();
  say('a key on the screen', '< 8 ms', `${ms(middle(times))}, 95 of 100 within ${ms(most95(times))}`, most95(times) < 8);
}
// An answer that comes: 60 pieces a second, with code and a table in it.
const words = 'I have read it all. **The cause** is that the `requestAnimationFrame` loop draws the whole list again, so with each new word the whole page is laid out anew.\n\n```ts\nconst every = 1000 / refreshRate(); // each time the screen draws\n```\n\n- one small thing\n- and one more\n\n';
let [grown, seq] = [0, 3];
const grow = (chatId: string, itemId: string, at: number, add: string) => world.say({ type: 'grow', chatId, itemId, at, add, cursor: { epoch: 0, seq: ++seq } } as ServerFrame);
const stream = async (length: number, during?: () => Promise<unknown>) => {
  const end = now() + length;
  const beside = during?.();
  while (now() < end) {
    const at = grown % words.length;
    const add = words.slice(at, at + 5);
    grow('smooth', 'row3', grown, add);
    grown += add.length;
    await pause(16);
  }
  await beside;
};
await stream(1500);
{
  const [cpu, from, before] = [ct.cpu(), now(), ct.count()];
  await stream(10_000);
  const took = now() - from;
  const share = ((ct.cpu() - cpu) / took) * 100;
  const after = ct.count();
  say('an answer that comes, 120×40', '< 3 %', `${share.toFixed(1)} % of a core, ${Math.round((after.frames - before.frames) / (took / 1000))} pictures a second, ${Math.round((after.bytes - before.bytes) / (after.frames - before.frames))} bytes each`, share < 3);
  let times: number[] = [];
  await stream(3500, async () => { times = await typed(); });
  say('a key while it comes', '< 8 ms', `${ms(middle(times))}, 95 of 100 within ${ms(most95(times))}`, middle(times) < 8);
}

// Ten chats, and as much said in them as in an hour.
world.say({ type: 'lists', whole: false, projects: [], chats: names.map((name, at) => chatOf(name, `Long chat number ${at + 1}`)), goals: [], gone: [] } as unknown as ServerFrame);
await pause(200);
for (const [at] of names.entries()) await goTo(`number ${at + 1}`, /part 100/);
await goTo('smoother', /Write a very long one/);
for (let i = 0; i < 6000; i++) {
  const add = words.slice(grown % words.length, (grown % words.length) + 10);
  grow('smooth', 'row3', grown, add);
  grown += add.length;
  if (i % 200 === 0) await pause(30);
}
await pause(1000);
const memory = ct.memory();
say('memory after ten chats and an hour of words', '< 40 MB', `${memory.toFixed(1)} MB`, memory < 40);

await ct.close();
world.close();
rmSync(home, { recursive: true, force: true });
process.exitCode = report.every(([, , , isGood]) => isGood) ? 0 : 1;
