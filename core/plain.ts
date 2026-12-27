// What turns the direction of writing round: with it a name could show something else than it says.
const turning = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** Text of one line, at most `most` characters, cut at a word where the language has spaces. */
export function plain(text: string, most: number): string {
  const line = text.replace(turning, '').replace(/[\p{Cc}\s]+/gu, ' ').trim();
  const signs = [...line];
  if (signs.length <= most) return line;
  const cut = signs.slice(0, most - 1).join('');
  const lastWord = signs[most - 1] === ' ' ? cut.length : cut.lastIndexOf(' ');
  return `${cut.slice(0, lastWord > cut.length / 2 ? lastWord : undefined).trimEnd()}…`;
}

/** What an agent wrote, without the signs that only say how it is drawn: for a line that shows a piece of it. */
export const unmarked = (text: string): string =>
  text
    .replace(/^\s*(?:```.*|[|:\s-]*-{3}[|:\s-]*)$/gm, '')
    .replace(/^\s*\|.*$/gm, (row) => row.split('|').map((cell) => cell.trim()).filter(Boolean).join(', '))
    .replace(/^\s*(?:#{1,6}|>|[-*+])\s+/gm, '')
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/\*\*|`/g, '');
