import { nameOf } from './links.ts';

/** So long a command may stand in a line of the talk; opened, it is there whole. */
const longest = 40;
/** A path that is no longer than this is said whole: what `rm` was given is not to be guessed. */
const shortPath = 24;

/** Where the first command ends: at the first `;`, `&`, `|` or new line that is not within quotes or a `$(…)`. */
function endOfFirst(line: string): number {
  let quote = '';
  let depth = 0;
  for (let at = 0; at < line.length; at++) {
    const sign = line[at]!;
    if (sign === '\\' && quote !== "'") at += 1;
    else if (quote) quote = sign === quote ? '' : quote;
    else if (sign === '"' || sign === "'" || sign === '`') quote = sign;
    else if (sign === '(') depth += 1;
    else if (sign === ')') depth -= 1;
    // `2>&1` and `&>` are a part of it.
    else if (depth <= 0 && (sign === ';' || sign === '\n' || sign === '|' || (sign === '&' && line[at - 1] !== '>' && line[at + 1] !== '>'))) return at;
  }
  return line.length;
}

/** The way to a folder at the beginning. Not one that is reckoned (`$(…)`): that runs something itself. */
const way = /^cd\s+("[^"\n$`]*"|'[^'\n]*'|[^\s;&|"'$`]+)\s*(?:;|&&|\n)\s*/;
/** What says nothing of what is done: a remark, and how the shell is to take the rest. */
const idle = /^(?:#[^\n]*\n|set\s+[-+]\w+(?:\s+pipefail)?\s*(?:;|&&|\n))\s*/;
const runners = new Set(['node', 'bun', 'deno', 'tsx', 'python', 'python3', 'bash', 'sh', 'zsh', 'ruby', 'perl']);

/** A long path by its end, with a sign for the rest. A branch, a package or an address looks like one and is none, so only what begins like a path is taken for it. */
const pathOf = (word: string): string => (word.length > shortPath && /^(?:~|\.{1,2})?\/[^"'`$*]*$/.test(word) ? `…/${nameOf(word.replace(/\/+$/, ''))}` : word);

export interface Short {
  said: string;
  /** The folder it runs in, by its name, where it was sent to one that is not `folder`. */
  where: string | null;
}
/** What a command is at heart: what it runs first, and "…" for whatever else was handed to it or comes after it. `isWrong`: it failed, and nobody knows which part of it, so nothing is cut off as long as there is room. */
export function shortOf(command: string, folder?: string, isWrong = false): Short {
  let rest = command.trim();
  let where: string | null = null;
  for (;;) {
    const found = rest.match(way) ?? rest.match(idle);
    if (!found || found[0].length >= rest.length) break;
    if (found[1] !== undefined) {
      const to = found[1].replace(/^["']|["']$/g, '').replace(/(?<=.)\/+$/, '');
      where = to === folder || to === '.' ? null : nameOf(to);
    }
    rest = rest.slice(found[0].length);
  }
  const end = isWrong ? rest.length : endOfFirst(rest);
  const [program = '', ...given] = rest.slice(0, end).trim().split(/\s+/);
  const script = runners.has(program) ? given.findIndex((word) => !word.startsWith('-')) : -1;
  // Whoever runs a file wants to know which, not where it lies.
  const words = given.map((word, at) => (at === script && /^[\w@.~/-]+$/.test(word) ? nameOf(word) : pathOf(word)));
  let said = pathOf(program);
  let count = 0;
  while (count < words.length && said.length + 1 + words[count]!.length <= longest) said += ` ${words[count++]!}`;
  return { said: count < words.length || rest.slice(end).trim() !== '' ? `${said} …` : said, where };
}
