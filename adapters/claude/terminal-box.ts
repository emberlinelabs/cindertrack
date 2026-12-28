import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

import type { Beside } from '../contract.ts';
import { trouble } from './asks.ts';

/**
 * The box of Claude's own program, in which a person writes. Words are not typed into it: `!`, a last `\` or a tab mean something there, and what is pasted
 * reaches Claude as something pasted. But it opens what stands in the box in an editor (⌃G), and for one moment that editor is we.
 */

/**
 * Takes an order that lies ready (`next`: these words into the box; `read`: only say what stands there), each once. `late`: the key was ours, and nobody
 * waits for it any more. Else it is the person who wants their editor.
 */
const script = `#!/bin/sh
box="$CINDERTRACK_BOX"
case "$1" in */claude-prompt-*) ;; *) exec \${CINDERTRACK_OWN_EDITOR:-vi} "$1";; esac
say() { printf '%s' "$1" > "$box/said.new" && mv "$box/said.new" "$box/said"; exit 0; }
if mv "$box/read" "$box/taken" 2>/dev/null; then cat "$1" > "$box/draft"; say read; fi
if mv "$box/next" "$box/taken" 2>/dev/null; then
  cat "$1" > "$box/draft"
  if grep -q '\\[Image #[0-9]' "$1"; then say picture; fi
  cat "$box/taken" > "$1"
  say put
fi
if mv "$box/late" "$box/taken" 2>/dev/null; then exit 0; fi
exec \${CINDERTRACK_OWN_EDITOR:-vi} "$1"
`;

const opensWithin = 1_500;
const looksAgainIn = 100;
/** After this a key of ours that nothing came of was lost, and the next ⌃G is the person's. */
const lateFor = 10_000;
/** Claude reads the file once more after its editor has ended. */
const settlesIn = 60;
const hearsWithin = 300;

export interface BoxPorts {
  folder: string;
  press(keys: string): Promise<boolean>;
  hold: Beside['hold'];
  /** Claude asks something, or a menu is open: a key would choose there. */
  isAsking(): boolean;
  /** Resolves when it asks nothing, or with false when the wait was called off. */
  untilFree(messageId: string | null): Promise<boolean>;
}

export function boxOf({ folder, press, hold, isAsking, untilFree }: BoxPorts) {
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const editor = path.join(folder, 'editor');
  fs.writeFileSync(editor, script, { mode: 0o700 });
  const at = (name: string) => path.join(folder, name);
  let line = Promise.resolve();
  /** What the box has to hold again once nothing stands before it: the words of the person in the place of `ours`. */
  let owed: { draft: string; ours: string } | null = null;
  let isAtWork = false;
  /** Keys that were typed before a question opened are still kept back. */
  let isAside = false;
  /** So many looks in a row nothing was asked: between two questions there is one such moment. */
  let quietLooks = 0;

  /** Our editor runs and has not come to its end; the person's own, which takes its place, does not count. */
  const isStarting = () => (spawnSync('ps', ['-Ao', 'args='], { encoding: 'utf8', timeout: 5_000 }).stdout ?? '').includes(editor);

  /** Null: no editor opened, so what is in front is no box. */
  async function order(what: 'next' | 'read', words = ''): Promise<{ said: string; draft: string } | null> {
    for (const name of ['read', 'next', 'taken', 'said']) fs.rmSync(at(name), { force: true });
    fs.writeFileSync(at('order'), words, { mode: 0o600 });
    fs.renameSync(at('order'), at(what));
    const isSaid = async () => {
      for (let until = Date.now() + opensWithin; !fs.existsSync(at('said')); await pause(10)) {
        if (Date.now() <= until) continue;
        // On a busy computer the start alone may take that long.
        if (!isStarting()) return false;
        until = Date.now() + looksAgainIn;
      }
      return true;
    };
    // Also a key of which nobody knows whether it has arrived may open it.
    await press('\x07');
    if (!(await isSaid())) {
      try {
        // Back, before an editor that comes late finds it.
        fs.renameSync(at(what), at('late'));
        setTimeout(() => fs.rmSync(at('late'), { force: true }), lateFor).unref();
        return null;
      } catch {
        if (!(await isSaid())) return null;
      }
    }
    await pause(settlesIn);
    return { said: fs.readFileSync(at('said'), 'utf8'), draft: fs.readFileSync(at('draft'), 'utf8').trimEnd() };
  }

  async function putBack(draft: string, ours = ''): Promise<void> {
    owed = null;
    if (!draft.trim() && !ours) return;
    const there = isAsking() ? null : await order('next', draft);
    if (!there && isAsking()) owed = { draft, ours };
    // Written since.
    const theirs = there?.draft.replace(ours.trim(), '') ?? '';
    if (theirs.trim()) await order('next', `${draft}${theirs}`);
  }

  /** Whoever has to answer a question over there needs the keys. What was typed before it opened was meant for the box. */
  async function isFree(messageId: string | null): Promise<boolean> {
    if (!isAsking()) return untilFree(messageId);
    await hold('aside');
    const isIt = await untilFree(messageId);
    await hold('back');
    return isIt;
  }

  /** Whatever happens, what the person had begun to write stands in the box again. */
  async function deliver(words: string, messageId: string | null, isHeard: () => boolean): Promise<void> {
    if (owed) await putBack(owed.draft, owed.ours);
    const calledOff = () => trouble('stopped', 'Stopped before the agent was given it');
    let before: Awaited<ReturnType<typeof order>>;
    // The space closes a menu that a name with "@" or "/" at the end would open. Claude leaves it out.
    while (!(before = await order('next', `${words} `))) {
      if (!isAsking()) throw trouble('not-taken', 'Something else is open in the terminal. Close it there and send the message again.');
      if (!(await isFree(messageId))) throw calledOff();
    }
    if (before.said === 'picture') throw trouble('not-taken', 'A picture stands in the box of the terminal and cannot be put aside. Send it there or take it out, then send this message again.');
    let ours = words;
    try {
      for (let tries = 0; tries < 2; tries++) {
        if (!(await isFree(messageId))) throw calledOff();
        await press('\r');
        for (const until = Date.now() + hearsWithin; !isHeard() && Date.now() < until; ) await pause(10);
        const now = isAsking() ? null : await order('read');
        // No box: it was a command that has opened a menu.
        if (now && now.draft.trim() === words.trim()) continue;
        ours = '';
        return;
      }
      throw trouble('not-taken', 'Claude did not take the message in its terminal. A hook of your own may have refused it.');
    } finally {
      await putBack(before.draft, ours);
    }
  }

  /** Takes what waits in Claude's own queue out of it. Null: there was no way to it. */
  async function pull(): Promise<string | null> {
    const before = isAsking() ? null : await order('next', '');
    // A picture stays where it is, and from a box that is not empty the key does something else.
    if (before?.said !== 'put') return null;
    // From an empty box this key brings back what was not read yet, all of it.
    await press('\x1b[A');
    await pause(settlesIn);
    return (await order('next', before.draft))?.draft ?? null;
  }

  async function letGo(): Promise<void> {
    isAside = isAsking();
    await hold(isAside ? 'aside' : 'go');
  }
  /** While something is pressed from here the keys of the person wait, or their words would stand among ours. */
  const alone = async <T>(work: () => Promise<T>): Promise<T> => {
    isAtWork = true;
    await hold('back');
    try {
      return await work();
    } finally {
      isAtWork = false;
      await letGo();
    }
  };
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = line.then(work);
    line = mine.then(() => {}, () => {});
    return mine;
  };
  return {
    /** For the `env` of Claude's settings, where it is stronger than the person's own. */
    environment: (own: NodeJS.ProcessEnv) => ({ EDITOR: editor, VISUAL: editor, CINDERTRACK_BOX: folder, CINDERTRACK_OWN_EDITOR: own.VISUAL || own.EDITOR || 'vi' }),
    deliver: (words: string, messageId: string | null, isHeard: () => boolean) => inTurn(async () => {
      if (!(await untilFree(messageId))) throw trouble('stopped', 'Stopped before the agent was given it');
      await alone(() => deliver(words, messageId, isHeard));
    }),
    pull: () => inTurn(() => alone(pull)),
    /** What stands in it. Null: there is none in front. */
    read: () => inTurn(() => alone(async () => (isAsking() ? null : ((await order('read'))?.draft ?? null)))),
    put: (words: string) => inTurn(() => alone(() => putBack(words))),
    /** Again and again: once nothing is asked any more, the box is as the person had it. */
    look(): void {
      quietLooks = isAsking() ? 0 : quietLooks + 1;
      if (isAtWork || !(isAside || owed) || quietLooks < 3) return;
      isAtWork = true;
      void inTurn(() => alone(async () => { if (owed) await putBack(owed.draft, owed.ours); }));
    },
  };
}
