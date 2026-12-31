import { namedSkills } from '../../protocol/goals.ts';
import { codeFence as fence, codeSpan as inline, placesOf, skillPlacesOf, type Named } from '../../protocol/preset-names.ts';

/** A stretch of a message being typed. `command`: what it calls; `mention`: what it names behind "@"; `sign`: what makes a line a list, a quote or a heading; `code`: words an agent takes literally. */
export interface Stretch {
  text: string;
  is: 'words' | 'command' | 'mention' | 'sign' | 'code';
}

// shortcut: told by its form, for who sent it may know commands we do not; "$path" at the head of a message looks like a skill of Codex. Ask the agent's list once that disturbs.
const command = /^(?:\/[\p{L}\p{N}][\p{L}\p{N}_:.-]*|\$[a-z][a-z0-9_:-]*)(?=\s|$)/u;
/** The command a message begins with, with its sign. A path is none. */
export const commandIn = (text: string): string | null => command.exec(text)?.[0] ?? null;

/** A file, or the title of another chat or a goal, as the list behind "@" writes them. */
// shortcut: told by its form, so a file without a folder or an ending ("@Makefile") stays plain. Ask for the names of the files once that disturbs.
const written = /(?<![^\s(])@(?:"[^"\n]+"|“[^”\n]+”|[^\s"“@]*(?:\/[^\s"“@]*[\p{L}\p{N}_-]|\/|\.[\p{L}\p{N}]+))/gu;
/** A text in pieces: plain words, and what they name. Of a preset only a name that its agent is told of, and our skills. */
export function mentionsIn(text: string, presets: readonly Named[]): { text: string; isMention: boolean }[] {
  const places = [...placesOf(text, presets), ...skillPlacesOf(text, namedSkills), ...[...text.matchAll(written)].map((one) => ({ from: one.index, to: one.index + one[0].length }))].sort((a, b) => a.from - b.from || b.to - a.to);
  const all: { text: string; isMention: boolean }[] = [];
  let at = 0;
  for (const { from, to } of places) {
    if (from < at) continue;
    all.push({ text: text.slice(at, from), isMention: false }, { text: text.slice(from, to), isMention: true });
    at = to;
  }
  return [...all, { text: text.slice(at), isMention: false }].filter((one) => one.text);
}

const sign = /^(\s*)([-*+]|\d{1,9}[.)]|>|#{1,6})(?=\s)/;
/** Longer ones are marked no more: every key would read them all. */
const mostRead = 20_000;

/** All of the text, in order: put together it is the text again. */
export function stretchesOf(text: string, presets: readonly Named[] = []): Stretch[] {
  if (text.length > mostRead) return [{ text, is: 'words' }];
  const all: Stretch[] = [];
  const add = (piece: string, is: Stretch['is']) => {
    const last = all.at(-1);
    if (last?.is === is) last.text += piece;
    else if (piece) all.push({ text: piece, is });
  };
  const addPlain = (words: string) => mentionsIn(words, presets).forEach((one) => add(one.text, one.isMention ? 'mention' : 'words'));
  const addWords = (line: string) => {
    let at = 0;
    for (const found of line.matchAll(inline)) {
      addPlain(line.slice(at, found.index));
      add(found[0], 'code');
      at = found.index + found[0].length;
    }
    addPlain(line.slice(at));
  };
  // While its last letter is still typed it is none yet.
  const called = commandIn(text);
  const isCalled = called !== null && called.length < text.length;
  let open: string | null = null;
  for (const [index, line] of text.split(/(?<=\n)/).entries()) {
    if (isCalled && index === 0) {
      add(called, 'command');
      addWords(line.slice(called.length));
      continue;
    }
    const [, marks] = fence.exec(line) ?? [];
    if (open !== null) {
      add(line, 'code');
      if (marks?.startsWith(open) && line.trim() === marks) open = null;
    } else if (marks) {
      add(line, 'code');
      open = marks;
    } else {
      const [begin = '', space = '', its = ''] = sign.exec(line) ?? [];
      add(space, 'words');
      add(its, 'sign');
      addWords(line.slice(begin.length));
    }
  }
  return all;
}
