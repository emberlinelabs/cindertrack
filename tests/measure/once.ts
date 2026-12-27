// Measures the CinderTrack this file lies in, once.
import assert from 'node:assert/strict';
import { cpSync, constants, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';

import { makeHome, type Made, type Size } from './home.ts';
import { slowLine, startCore, type Measured } from './load.ts';
import { middle, most, onDesk, onPhone } from './page.ts';

export interface Taken {
  value: number;
  /** What was there to be seen, by count. */
  saw: string;
}
export type Numbers = Record<string, Taken>;

const sizes = { small: { agents: 3, workMs: 6_000, restMs: 3_000, letters: 20 }, year: { agents: 20, workMs: 60_000, restMs: 60_000, letters: 100 } };
let stopNow = async () => {};
const clone = (from: string, to: string) => cpSync(from, to, { recursive: true, mode: constants.COPYFILE_FICLONE, preserveTimestamps: true });

/** Of the database as whoever opens it now finds it, whatever of that still stands in the file beside it. */
function sizeOf(home: string): number {
  const db = new DatabaseSync(path.join(home, 'data/cindertrack.db'), { readOnly: true, timeout: 60_000 });
  try {
    return Number(db.prepare('SELECT page_count * page_size AS bytes FROM pragma_page_count, pragma_page_size').get()!.bytes);
  } finally {
    db.close();
  }
}

/** `top/kept` is the home as it was made; what is measured works in a copy of it, always in the same place, because the paths in it are whole. */
export async function measure(top: string, size: Size, { workMs = sizes[size].workMs } = {}): Promise<Numbers> {
  const [kept, home, noted] = [path.join(top, 'kept'), path.join(top, 'home'), path.join(top, 'made.json')];
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  let made: Made;
  if (existsSync(noted)) made = JSON.parse(readFileSync(noted, 'utf8'));
  else {
    made = makeHome(home, size, 1);
    renameSync(home, kept);
    writeFileSync(noted, JSON.stringify(made));
  }
  clone(kept, home);
  const { agents, restMs, letters } = sizes[size];
  const numbers: Numbers = {};
  const note = (name: string, value: number, saw: string) => (numbers[name] = { value: Math.round(value * 10) / 10, saw });
  let core: Measured | null = null;
  const end = async () => {
    await core?.stop();
    rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  };
  stopNow = end;
  const line = await slowLine(() => core!.address, { delayMs: 75, bitsPerSecond: 1_600_000 });
  try {
    core = await startCore(home, line.address);
    note('start', core.startedIn, 'the answer of the core');

    const finds: number[] = [];
    let hits = 0;
    const find = async () => {
      for (const words of ['harbour board', 'bến cảng', 'Prüfung', 'tide', 'nobody wrote this']) {
        const began = performance.now();
        hits += (await core!.ask(`/api/find?words=${encodeURIComponent(words)}`)).words.length;
        finds.push(performance.now() - began);
      }
    };

    let ids: string[] = [];
    const phone = await onPhone({ line, code: await core.code(), longest: made.longest, lastWords: made.lastWords }, async ({ bytesFor }) => {
      ids = await core!.work(made.changed.project, agents);
      const bytes = await bytesFor(workMs / 4);
      assert.ok(bytes > 0, 'nothing came over the line');
      note('line-hour', (bytes * 3_600_000) / (workMs / 4) / 1e6, `the list, while ${agents} agents work`);
    });
    note('list-first', phone.first.ms, `${phone.first.lines} lines`);
    note('list-again', phone.second.ms, `${phone.second.lines} lines`);
    note('long-chat', phone.chat.ms, `its last words, ${phone.chat.rows} rows drawn`);

    await core.silence();
    const [desk, files] = await Promise.all([
      onDesk({ address: core.address, code: await core.code(), watched: ids[0]!, longest: made.longest, lastWords: made.lastWords, letters, ms: workMs }),
      (async () => {
        // What a person does beside it: looks for words, at what changed, and at the numbers.
        await find();
        const changes = await core!.ask(`/api/projects/${made.changed.project}/git/changes`);
        await core!.ask('/api/stats');
        await find();
        return changes.total as number;
      })(),
    ]);
    const silence = await core.silence();
    assert.ok(hits > 0, 'the search found nothing');
    assert.ok(files >= made.changed.files, `${files} changed files were told`);
    assert.ok(desk.words.length > (workMs / 1000) * 20, `only ${desk.words.length} pieces came to the screen`);
    assert.ok(desk.isTyped, 'letters were lost');
    note('word', most(desk.words), `${desk.words.length} pieces`);
    note('letter', most(desk.typed), `${desk.typed.length} letters`);
    assert.ok(desk.scrolled > 1000, 'nothing moved');
    note('frame', most(desk.frames), `${desk.frames.length} frames, ${Math.round(desk.scrolled)} px`);
    note('find', most(finds), `${hits} finds, the slowest ${Math.round(Math.max(...finds))} ms`);
    note('silence', silence.ms, `${Math.round(silence.own)} ms of it its own work, ${files} files`);

    note('memory-core', core.memory(core.pid), `${made.chats} chats`);
    const runners = core.runners();
    assert.equal(runners.length, agents);
    note('memory-runner', middle(runners.map(core.memory)), `${runners.length} runners`);
    note('memory-page', desk.memory, 'a long chat');

    await core.enough(ids);
    // What was begun may come to its end first; then nothing may stir.
    await pause(5_000);
    const [before, used] = [core.disk(), core.processor([core.pid, ...runners])];
    const from = performance.now();
    await pause(restMs);
    note('rest-processor', ((core.processor([core.pid, ...runners]) - used) * 100_000) / (performance.now() - from), `${runners.length} chats at rest`);
    const written = core.disk().filter((file) => !before.includes(file)).map((file) => file.split(' ')[0]);
    note('rest-writes', written.length, written.slice(0, 3).join(', ') || `none of ${before.length} files`);
    assert.equal(core.runners().length, agents, 'they rest and are not gone');

    // The file is made smaller only while nobody works.
    await core.endAgents();
    await core.act({ type: 'archive', chatId: made.heaviest, archived: true });
    await core.ask('/api/space/chats');
    await core.ask('/api/space/chats', { method: 'POST', body: { ids: [made.heaviest] } });
    const wide = sizeOf(home);
    const { cleared } = await core.ask('/api/space');
    await core.silence();
    const going = core.ask(`/api/space/cleared/${cleared.find(({ piece }: { piece: string }) => piece === made.heaviest).id}`, { method: 'DELETE' });
    await core.goneFrom(made.heaviest);
    const deleting = await core.silence();
    note('delete', deleting.ms, `${Math.round(deleting.own)} ms of it its own work, ${Math.round(made.heavy / 1e6)} MB`);
    await going;
    for (const end = performance.now() + 120_000; sizeOf(home) > wide - made.heavy / 2; await pause(50)) assert.ok(performance.now() < end, 'the file did not become smaller');
    const clearing = await core.silence();
    note('clearing', clearing.ms, `${Math.round(clearing.own)} ms of it its own work, ${Math.round(made.heavy / 1e6)} MB gone`);
    return numbers;
  } finally {
    line.close();
    await end();
  }
}

if (import.meta.main) {
  const [top, size] = process.argv.slice(2) as [string, Size];
  const measuring = measure(top, size);
  // Ended from outside: the core and its agents go first. A second time ends it at once.
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void stopNow().finally(() => process.exit(1)));
  console.log(JSON.stringify(await measuring));
}
