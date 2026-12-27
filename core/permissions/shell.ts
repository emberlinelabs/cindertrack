/**
 * Reads a command line as a shell would, as far as one can without running it. `partsOf` is for saying yes: it knows only what it fully understands
 * and gives null for all else. `anyPartsOf` is for saying no: it finds commands in whatever stands there, and may find some that are none.
 */

/** The words of one command, quotes taken off. `hasPattern`: the shell puts names of files in the place of one of them. */
export interface Command {
  words: string[];
  hasPattern: boolean;
}

/** What stands for itself in every shell, also in zsh. */
const plain = /[\p{L}\p{M}\p{N}_@%+:,./=-]/u;
const pattern = /[*?[\]{}]/;
const hidden = /[\p{C}\p{Zl}\p{Zp}]|(?! )\p{Zs}/u;
/** Throwing words away, or putting those of errors among the others, writes nothing. */
const quiet = /^(?:[12&]?> ?\/dev\/null|2>&1)(?=\s|$|[|;&])/;

/**
 * Commands one after the other, or into each other (`|`, `&&`, `||`, `;`). Null: there is something in it that starts, writes or stands for something
 * else (`$`, backticks, redirects, brackets, `&`, a line of its own), or that is not whole.
 */
export function partsOf(line: string): Command[] | null {
  // Signs nobody sees come to us written out.
  if (hidden.test(line) || line.includes('\\u{')) return null;
  const parts: Command[] = [];
  let now: Command = { words: [], hasPattern: false };
  let word: string | null = null;
  const endWord = () => {
    if (word !== null) now.words.push(word);
    word = null;
  };
  for (let at = 0; at < line.length; at++) {
    const sign = line[at]!;
    const rest = line.slice(at);
    if (sign === ' ') {
      endWord();
      continue;
    }
    const thrown = word === null && quiet.exec(rest);
    if (thrown) {
      at += thrown[0].length - 1;
      continue;
    }
    const joint = /^(?:\|\||&&|\||;)/.exec(rest)?.[0];
    if (joint) {
      endWord();
      if (now.words.length === 0) return null;
      parts.push(now);
      now = { words: [], hasPattern: false };
      at += joint.length - 1;
      continue;
    }
    if (sign === "'") {
      const end = line.indexOf("'", at + 1);
      if (end < 0) return null;
      word = (word ?? '') + line.slice(at + 1, end);
      at = end;
    } else if (sign === '"') {
      let said = '';
      for (at++; line[at] !== '"'; at++) {
        if (at >= line.length || line[at] === '$' || line[at] === '`') return null;
        if (line[at] === '\\' && /["\\$`]/.test(line[at + 1] ?? '')) at++;
        said += line[at];
      }
      word = (word ?? '') + said;
    } else if (sign === '\\') {
      if (at + 1 >= line.length) return null;
      word = (word ?? '') + line[++at];
    } else if (pattern.test(sign) || (sign === '~' && word === null)) {
      now.hasPattern = true;
      word = (word ?? '') + sign;
      // At the head of a word zsh reads `=ls` as the place of a program.
    } else if ((plain.test(sign) && !(sign === '=' && word === null)) || (/[~^]/.test(sign) && word !== null)) word = (word ?? '') + sign;
    else return null;
  }
  endWord();
  // A last ";" ends the line, anything else waits for more.
  if (now.words.length > 0) parts.push(now);
  else if (!/;\s*$/.test(line)) return null;
  // `A=b program`: what a program is told before it begins can change all it does.
  return parts.every(({ words: [program] }) => !/^$|=|^[{}]$/.test(program!)) ? parts : null;
}

/** One command and nothing beside it; null for all else. */
export function commandOf(line: string): Command | null {
  const parts = partsOf(line);
  return parts?.length === 1 && !/[;>]/.test(line.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, '')) ? parts[0]! : null;
}

export const nameOf = (word = ''): string => word.slice(word.lastIndexOf('/') + 1);

/** Programs that run the command that stands behind them, with how many words of their own may come between. */
const before = new Set(['sudo', 'doas', 'env', 'command', 'builtin', 'exec', 'nohup', 'nice', 'ionice', 'time', 'timeout', 'stdbuf', 'setsid', 'xargs', 'watch', 'caffeinate', 'then', 'do', 'else', '!', 'if', 'while']);
const shells = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'eval']);

/** Every place where a command could begin, however it is wrapped. */
export function anyPartsOf(line: string, depth = 0): string[][] {
  // What goes on in the next line, and quotes within a word (`gi''t`), are read as the shell does.
  const pieces: string[][] = [[]];
  let word: string | null = null;
  const inner: string[] = [];
  const endWord = () => {
    if (word !== null) pieces.at(-1)!.push(word);
    word = null;
  };
  const text = line.replace(/\\\r?\n/g, '');
  for (let at = 0; at < text.length; at++) {
    const sign = text[at]!;
    if (sign === "'" || sign === '"') {
      let end = at + 1;
      while (end < text.length && text[end] !== sign) end += sign === '"' && text[end] === '\\' ? 2 : 1;
      const said = text.slice(at + 1, end);
      word = (word ?? '') + (sign === '"' ? said.replace(/\\(["\\$`])/g, '$1') : said);
      if (sign === '"') for (const [, one, other] of said.matchAll(/\$\(([^)]*)\)|`([^`]*)`/g)) inner.push(one ?? other ?? '');
      at = end;
    } else if (sign === '\\') word = (word ?? '') + (text[++at] ?? '');
    else if (/\s/.test(sign) && sign !== '\n') endWord();
    else if (/[\n;&|()`{}<>]/.test(sign) || (sign === '$' && text[at + 1] === '(')) {
      endWord();
      if (pieces.at(-1)!.length > 0) pieces.push([]);
    } else word = (word ?? '') + sign;
  }
  endWord();
  const found = pieces.flatMap((words) => begun(words));
  if (depth >= 4) return found;
  for (const words of found) if (shells.has(nameOf(words[0]))) inner.push(...words.slice(1).filter((one) => !one.startsWith('-')));
  return [...found, ...inner.flatMap((one) => anyPartsOf(one, depth + 1))];
}

/** The command itself, and what it is when all that may stand before one is taken off. */
function begun(words: string[]): string[][] {
  const all: string[][] = [];
  let rest = words;
  for (;;) {
    while (/^[A-Za-z_]\w*=/.test(rest[0] ?? '')) rest = rest.slice(1);
    if (rest.length === 0) return all;
    all.push(rest);
    if (!before.has(nameOf(rest[0]))) return all;
    const next = rest.findIndex((one, at) => at > 0 && !one.startsWith('-') && !/^[\d.]+[smhd]?$/.test(one));
    if (next < 0) return all;
    rest = rest.slice(next);
  }
}
