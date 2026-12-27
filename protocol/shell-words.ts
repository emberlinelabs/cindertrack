/** A command as one line, and as the words a program is given. No variables, no pipes: what looks like one is a word. */

const bare = /^[^\s"'\\]+$/;

/** Read again by `wordsOf` it gives the same words. */
export const lineOf = (words: string[]): string =>
  words.map((word) => (bare.test(word) ? word : `"${word.replace(/["\\]/g, '\\$&')}"`)).join(' ');

/** Null: a quote is still open. */
export function wordsOf(line: string): string[] | null {
  const words: string[] = [];
  let word: string | null = null;
  let quote = '';
  for (let at = 0; at < line.length; at++) {
    const sign = line[at]!;
    if (quote) {
      if (sign === quote) quote = '';
      else if (sign === '\\' && quote === '"' && /["\\$`]/.test(line[at + 1] ?? '')) word += line[++at]!;
      else word += sign;
    } else if (sign === '"' || sign === "'") {
      quote = sign;
      word ??= '';
    } else if (sign === '\\' && at + 1 < line.length) {
      // At the end of a line it only says that the command goes on.
      if (line[++at] !== '\n') word = (word ?? '') + line[at]!;
    } else if (/\s/.test(sign)) {
      if (word !== null) words.push(word);
      word = null;
    } else word = (word ?? '') + sign;
  }
  if (quote) return null;
  if (word !== null) words.push(word);
  return words;
}
