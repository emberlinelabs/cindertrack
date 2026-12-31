import { nameOf } from './links.ts';

/** So long a command may stand in a line of the talk; opened, it is there whole. */
const longest = 40;

/** Where the first command ends: at the first `;`, `&&`, `||`, `|` or new line that is not within quotes. */
function endOfFirst(line: string): number {
  let quote = '';
  for (let at = 0; at < line.length; at++) {
    const sign = line[at]!;
    if (sign === '\\') at += 1;
    else if (quote) quote = sign === quote ? '' : quote;
    else if (sign === '"' || sign === "'") quote = sign;
    else if (sign === ';' || sign === '\n' || sign === '|' || (sign === '&' && line[at + 1] === '&')) return at;
  }
  return line.length;
}

/** What a command is at heart: without the way to the folder it runs in, each path by its last name, and "…" for whatever else was handed to it or comes after it. */
export function shortOf(command: string): string {
  let rest = command.trim();
  for (let way = rest.match(/^cd\s+(?:"[^"\n]*"|'[^'\n]*'|[^\s;&]+)\s*(?:;|&&|\n)\s*/); way && way[0].length < rest.length; way = rest.match(/^cd\s+(?:"[^"\n]*"|'[^'\n]*'|[^\s;&]+)\s*(?:;|&&|\n)\s*/)) rest = rest.slice(way[0].length);
  const end = endOfFirst(rest);
  const words = rest.slice(0, end).trim().split(/\s+/).map((word) => (/^[~.\w/@-]*\/[\w.@-]+$/.test(word) ? nameOf(word) : word));
  let [said = ''] = words;
  let count = 1;
  while (count < words.length && said.length + 1 + words[count]!.length <= longest) said += ` ${words[count++]!}`;
  return count < words.length || rest.slice(end).trim() !== '' ? `${said} …` : said;
}
