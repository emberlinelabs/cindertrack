/** A text as the search compares it, and where each of its characters stood. */
export interface Plain {
  text: string;
  at: number[];
}

/** Without marks and capitals, "đ" as "d": so words are found with their marks and without, in both Unicode forms. */
export function plainOf(text: string): Plain {
  let plain = '';
  const at: number[] = [];
  let index = 0;
  for (const sign of text) {
    const bare = sign.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('đ', 'd');
    for (let n = 0; n < bare.length; n++) at.push(index);
    plain += bare;
    index += sign.length;
  }
  at.push(index);
  return { text: plain, at };
}

/** Signs of Chinese and Japanese, which are written without spaces: any of them may begin a word. */
export const unspaced = '[\\p{scx=Han}\\p{scx=Hira}\\p{scx=Kana}]';
const hasUnspaced = new RegExp(unspaced, 'u');

/** "UI" and "go" are words one looks for, and so is one letter of Chinese; a single Latin one begins a word in nearly every chat. */
export const isEnoughToFind = (letters: string): boolean => letters.length >= 2 || hasUnspaced.test(letters);

/** Where `words` stand in a text, from and to, as one phrase: any run of spaces is as good as another. */
export function placesOf(words: string, text: string): [from: number, to: number][] {
  const wanted = plainOf(words.trim()).text;
  if (!wanted) return [];
  const { text: plain, at } = plainOf(text);
  const phrase = new RegExp(wanted.split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'gu');
  return [...plain.matchAll(phrase)].map(({ index, 0: found }) => [at[index]!, at[index + found.length]!]);
}
