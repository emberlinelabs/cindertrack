/**
 * From here on it fills the box five times at a desk, thirteen times on a phone, and a hundred lines of a terminal 80 columns wide: nobody reads it
 * there any more, so it goes as a file. `ct` takes the number out of this line (`tui/build.rs`), and counts as a page does, in units of UTF-16.
 */
const longFrom = 8_000;
export const isLong = (text: string): boolean => text.length >= longFrom;

/**
 * Signs nobody sees and an agent reads: empty spaces, marks that turn text around, and tags. The joiners stay, since emoji and Persian are
 * written with them.
 */
const unseen = /[\u00ad\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\u{e0000}-\u{e007f}]/gu;
/** A flag of a region is made of a flag and tags; there they are seen. */
const flag = /\u{1f3f4}[\u{e0020}-\u{e007e}]+\u{e007f}/gu;

export function withoutUnseen(text: string): { text: string; removed: number } {
  let removed = 0;
  const clean = (part: string) => part.replace(unseen, () => (removed++, ''));
  let result = '';
  let at = 0;
  for (const match of text.matchAll(flag)) {
    result += clean(text.slice(at, match.index)) + match[0];
    at = match.index + match[0].length;
  }
  return { text: result + clean(text.slice(at)), removed };
}
