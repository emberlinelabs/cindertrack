/** A stretch of a message being typed. `command`: what it calls; `sign`: what makes a line a list, a quote or a heading; `code`: words an agent takes literally. */
export interface Stretch {
  text: string;
  is: 'words' | 'command' | 'sign' | 'code';
}

// shortcut: told by its form, for who sent it may know commands we do not; "$path" at the head of a message looks like a skill of Codex. Ask the agent's list once that disturbs.
const command = /^(?:\/[\p{L}\p{N}][\p{L}\p{N}_:.-]*|\$[a-z][a-z0-9_:-]*)(?=\s|$)/u;
/** The command a message begins with, with its sign. A path is none. */
export const commandIn = (text: string): string | null => command.exec(text)?.[0] ?? null;

const fence = /^ {0,3}(`{3,}|~{3,})/;
const sign = /^(\s*)([-*+]|\d{1,9}[.)]|>|#{1,6})(?=\s)/;
const inline = /(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g;
/** Longer ones are marked no more: every key would read them all. */
const mostRead = 20_000;

/** All of the text, in order: put together it is the text again. */
export function stretchesOf(text: string): Stretch[] {
  if (text.length > mostRead) return [{ text, is: 'words' }];
  const all: Stretch[] = [];
  const add = (piece: string, is: Stretch['is']) => {
    const last = all.at(-1);
    if (last?.is === is) last.text += piece;
    else if (piece) all.push({ text: piece, is });
  };
  const addWords = (line: string) => {
    let at = 0;
    for (const found of line.matchAll(inline)) {
      add(line.slice(at, found.index), 'words');
      add(found[0], 'code');
      at = found.index + found[0].length;
    }
    add(line.slice(at), 'words');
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
