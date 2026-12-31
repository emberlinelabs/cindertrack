/** What a helper is called by to begin as a preset of this name says: small letters, digits and hyphens. Undefined: it has no Latin letters. */
export const slugIn = (name: string) => name.replace(/đ/gi, 'd').normalize('NFD').toLowerCase().replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-|-$/g, '') || undefined;

/** As it is compared: "@đọc-kỹ" is "@doc-ky". */
const folded = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
/** The same, and where in the text each of its signs came from. */
function foldedWithPlaces(text: string): { plain: string; from: number[] } {
  let plain = '';
  const from: number[] = [];
  let at = 0;
  for (const sign of text) {
    const its = sign < '\x80' ? sign.toLowerCase() : folded(sign);
    for (let one = 0; one < its.length; one += 1) from.push(at);
    plain += its;
    at += sign.length;
  }
  return { plain, from: [...from, at] };
}

export interface Named {
  name: string;
  /** Left out: it cannot be called. */
  slug?: string | undefined;
}
/** Where a text names presets, such as "@review-safe" or "@Review safe": what the agent is told of, and what is shown as a tag. */
export function placesOf<One extends Named>(text: string, presets: readonly One[]): { preset: One; from: number; to: number }[] {
  const byName = new Map(text.includes('@') ? presets.flatMap((one) => (one.slug === undefined ? [] : [one.slug, folded(one.name)].map((name) => [name, one] as const))) : []);
  if (byName.size === 0) return [];
  // The longest first: of "Review" and "Review safe" the second is meant where both fit.
  const names = [...byName.keys()].sort((a, b) => b.length - a.length).map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  // Neither in an address or a path, nor the beginning of one, nor a part of a longer word.
  const named = new RegExp(`(?<![\\p{L}\\p{N}_.@/-])@(?:"(${names})"|"?(${names}))(?![\\p{L}\\p{N}_-]|[./@][\\p{L}\\p{N}])`, 'gu');
  const { plain, from } = foldedWithPlaces(text);
  return [...plain.matchAll(named)].map((found) => ({ preset: byName.get((found[1] ?? found[2])!)!, from: from[found.index]!, to: from[found.index + found[0].length]! }));
}

/** Where a text calls skills of ours. "@land/" is a folder and "@explain(" is code, as the list behind "@" and a paste write them. */
export const skillPlacesOf = <One extends Named>(text: string, skills: readonly One[]) => placesOf(text, skills).filter(({ to }) => !/^[/(]/.test(text.slice(to)));

/** A line that opens or closes a block of code, and code within a line. */
export const codeFence = /^ {0,3}(`{3,}|~{3,})/;
export const codeSpan = /(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g;
/** The words of a text that stand in no code, as the box tags them: a block that is not closed runs to the end. */
export function outsideCode(text: string): string {
  let open: string | null = null;
  return text.split('\n').map((line) => {
    const [, marks] = codeFence.exec(line) ?? [];
    if (open !== null) {
      if (marks?.startsWith(open) && line.trim() === marks) open = null;
      return '';
    }
    if (marks) open = marks;
    return marks ? '' : line.replace(codeSpan, ' ');
  }).join('\n');
}

/** The file that goes along with a message for a preset it names, and the name of the preset in that of a file. */
export const fileOfPreset = (name: string) => `preset ${name}`;
export const presetOfFile = (file: string): string | undefined => /^preset (.+)\.md$/.exec(file)?.[1];
