import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

import type { Beside } from '../../contract.ts';
import { trouble } from '../profile.ts';

/**
 * The box of Antigravity's own program, in which a person writes. Words are not typed into it, where `!` or a tab mean something: ⌃G opens what stands in it in
 * an editor (https://antigravity.google/docs/cli/prompting), and for one moment that editor is we. Without an order of ours it is the person who wants theirs.
 * `late`: the key was ours, and nobody waits for it any more.
 */
const script = `#!/bin/sh
box="\${0%/*}"
say() { printf '%s' "$1" > "$box/said.new" && mv "$box/said.new" "$box/said"; exit 0; }
if mv "$box/read" "$box/taken" 2>/dev/null; then cat "$1" > "$box/draft"; say read; fi
if mv "$box/next" "$box/taken" 2>/dev/null; then cat "$1" > "$box/draft"; cat "$box/taken" > "$1"; say put; fi
if mv "$box/late" "$box/taken" 2>/dev/null; then exit 0; fi
exec \${CINDERTRACK_OWN_EDITOR:-vi} "$1"
`;
const opensWithin = 1_500;
const looksAgainIn = 100;
/** After this a key of ours that nothing came of was lost, and the next ⌃G is the person's. */
const lateFor = 10_000;
const hearsWithin = 1_500;
const settlesIn = 40;
const bare = (text: string) => text.replace(/\s+/g, ' ').trim();

/** `folder`: without a space in its name, for the program parts the words of a command there. */
export function boxOf(folder: string, { press, hold }: Pick<Beside, 'press' | 'hold'>) {
  const at = (name: string) => path.join(folder, name);
  const editor = at('editor');
  writeFileSync(editor, script, { mode: 0o700 });
  let line = Promise.resolve();

  /**
   * Our editor runs and has not come to its end; the person's own, which takes its place, does not count. It has a file behind its name: without one that is the
   * program itself, among whose settings our editor stands.
   */
  const isStarting = () => (spawnSync('ps', ['-Awwo', 'args='], { encoding: 'utf8', timeout: 5_000 }).stdout ?? '').includes(`${editor} `);

  /** What stood in the box. Null: no editor opened, so what is in front is no box; or it ended before it said anything. */
  async function order(what: 'next' | 'read', words = ''): Promise<string | null> {
    for (const name of ['read', 'next', 'late', 'taken', 'said']) rmSync(at(name), { force: true });
    writeFileSync(at('order'), words, { mode: 0o600 });
    renameSync(at('order'), at(what));
    await press('\x07');
    let isGone = false;
    for (let until = Date.now() + opensWithin; !existsSync(at('said')); await pause(10)) {
      if (Date.now() <= until) continue;
      until = Date.now() + looksAgainIn;
      // On a busy computer the start alone may take that long.
      if (isStarting()) continue;
      if (existsSync(at(what))) {
        renameSync(at(what), at('late'));
        setTimeout(() => rmSync(at('late'), { force: true }), lateFor).unref();
        return null;
      }
      // It took the order and is not there. Looked at twice, for it may have come and gone between the two questions.
      if (isGone) return null;
      isGone = true;
    }
    return readFileSync(at('draft'), 'utf8').trimEnd();
  }

  /** What the person had begun to write, and what of ours may still stand there instead, while something stands before the box. */
  let [owed, ours] = ['', ''];
  const isOurs = (text: string) => ours !== '' && bare(text) === bare(ours);
  /** What the person wrote behind words of ours, for a sending may take longer than their keys are held back. */
  const behind = (found: string | null, words: string) => (found?.startsWith(words.trimEnd()) ? found.slice(words.trimEnd().length).trim() : '');
  const together = (...parts: string[]) => parts.filter(Boolean).join('\n');
  async function giveBack(draft: string, left = ''): Promise<void> {
    const all = together(owed, draft);
    if (!all && !left) return;
    const found = await order('next', all);
    [owed, ours] = found === null ? [all, left] : ['', ''];
    const news = behind(found, left);
    if (news && (await order('next', together(all, news))) === null) owed = news;
  }
  /** The same later, when the person may have written something new. */
  async function giveBackLate(): Promise<void> {
    const all = owed;
    const found = await order('next', all);
    if (found === null) return;
    const news = isOurs(found) ? '' : found;
    [owed, ours] = ['', ''];
    if (news && (await order('next', together(all, news))) === null) owed = news;
  }

  /** Meanwhile the keys of the person wait, or their words would stand among ours. */
  function alone<T>(work: () => Promise<T>): Promise<T> {
    const mine = line.then(async () => {
      await hold('back');
      try {
        return await work();
      } finally {
        await hold('go');
      }
    });
    line = mine.then(() => {}, () => {});
    return mine;
  }

  /**
   * Puts these words into the box and gives what stood there. The program takes what an editor leaves a moment later, and a key that comes before that is for
   * the line of the person: so they are put there until the box is seen to hold them. Each look leaves them there too, or it would bring back what it saw; and
   * the last one gets as long as the first took to arrive, or they would stand there again after they were sent.
   */
  async function put(words: string): Promise<string | null> {
    const found = await order('next', words);
    if (found === null) return null;
    const since = Date.now();
    let draft = isOurs(found) ? '' : found;
    ours = '';
    for (let tries = 1; tries <= 6; tries++) {
      await pause(tries * settlesIn);
      const now = await order('next', words);
      draft = together(draft, behind(now, words));
      if (now === null || bare(now) !== bare(words)) continue;
      await pause(Date.now() - since);
      return draft;
    }
    await giveBack(draft, words);
    return null;
  }

  return {
    editor,
    /**
     * Sends these words. Whatever happens, what the person had begun to write stands in the box again. False: they stood there and nothing came of it, as with a
     * command that opens a menu.
     */
    send: (words: string, isHeard: () => boolean, isCalledOff: () => boolean) => alone(async () => {
      const notTaken = () => trouble('not-taken', 'Something else is open in the terminal. Close it there and send the message again.');
      // A last "\\" would begin a new line.
      const draft = await put(words.endsWith('\\') ? `${words} ` : words);
      if (draft === null) throw notTaken();
      let isThere = true;
      try {
        for (let tries = 0; tries < 3; tries++) {
          if (isCalledOff()) throw trouble('stopped', 'Stopped before the agent was given it');
          await press('\r');
          for (const until = Date.now() + hearsWithin; !isHeard() && Date.now() < until; ) await pause(10);
          const now = isHeard() ? null : await order('read');
          isThere = now !== null && bare(now) === bare(words);
          if (!isThere) return isHeard();
        }
        throw notTaken();
      } finally {
        await giveBack(draft, isThere ? words : '');
      }
    }),
    /** What stands in it. Null: there is none in front. */
    read: () => alone(() => order('read')),
    put: (words: string) => {
      owed = together(owed, words);
      return alone(giveBackLate);
    },
    /** Again and again while the program is at rest: once nothing stands before the box, it is as the person had it. */
    look: () => (owed || ours ? alone(giveBackLate) : Promise.resolve()),
  };
}
