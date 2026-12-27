export type Mark = [from: number, to: number];

/** Small letters without marks, and for each of them where it stands in the text as written. */
function fold(text: string): { plain: string; at: number[] } {
  let plain = '';
  const at: number[] = [];
  let index = 0;
  for (const letter of text) {
    for (const bare of letter.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase()) {
      plain += bare;
      for (let part = 0; part < bare.length; part++) at.push(index);
    }
    index += letter.length;
  }
  at.push(index);
  return { plain, at };
}

export const wordsOf = (query: string): string[] => fold(query).plain.split(/\s+/).filter(Boolean);
const isLetter = (letter: string | undefined) => letter !== undefined && /[\p{L}\p{N}]/u.test(letter);

/** Where `word` stands best in it: at the beginning, at the beginning of a word, or inside one. */
function place(plain: string, word: string): { from: number; worth: number } | null {
  let inside = -1;
  for (let from = plain.indexOf(word); from >= 0; from = plain.indexOf(word, from + 1)) {
    if (from === 0) return { from, worth: 4 };
    if (!isLetter(plain[from - 1])) return { from, worth: 3 };
    if (inside < 0) inside = from;
  }
  return inside < 0 ? null : { from: inside, worth: 1 };
}

/**
 * How well a thing fits, 0 when it does not: each word has to stand in its name or in `beside`, such as its project. Marks need not be
 * typed; who types them gets those first that have them.
 */
export function fit(query: string, name: string, beside = ''): { worth: number; marks: Mark[] } {
  const words = wordsOf(query);
  const inName = fold(name);
  const inBeside = fold(beside).plain;
  const marks: Mark[] = [];
  let worth = 0;
  for (const word of words) {
    const found = place(inName.plain, word);
    if (found) {
      worth += 2 * found.worth;
      marks.push([inName.at[found.from]!, inName.at[found.from + word.length]!]);
    } else if (place(inBeside, word)) worth += 1;
    else return { worth: 0, marks: [] };
  }
  const asked = query.normalize('NFC').trim().toLowerCase();
  if (words.length > 0 && name.normalize('NFC').toLowerCase().includes(asked)) worth += words.length > 1 || asked !== words[0] ? 3 : 0;
  return { worth, marks: marks.sort((a, b) => a[0] - b[0]) };
}

/** A found piece of text for a narrow line: so much before the first mark that this one is still in view. `most`: letters before it. */
export function ledTo({ text, marks }: { text: string; marks: Mark[] }, most: number): { text: string; marks: Mark[] } {
  const first = marks[0]?.[0] ?? 0;
  if (first <= most) return { text, marks };
  const space = text.indexOf(' ', first - most);
  const from = space >= 0 && space < first ? space + 1 : first;
  return { text: `…${text.slice(from)}`, marks: marks.map(([a, b]) => [a - from + 1, b - from + 1]) };
}
