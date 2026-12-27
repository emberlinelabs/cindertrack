export interface Target {
  sign: '<' | '<=' | '>' | '>=' | '=';
  than: number;
  /** As it was written, or empty. */
  unit: string;
}

/** Told to an agent whose number can be taken for another. */
export const plainly = 'Write it with digits only and a point before decimals, not exactly three of them, like 12000 or 16.38, in the unit of the target.';

const time = String.raw`\d+(?: ?(?:h|hours?|m|min|minutes?) ?\d+(?:[.,]\d+)?)+ ?(?:m|min|minutes?|ms|s|sec|seconds?)(?!\p{L})`;
const spaced = String.raw`[1-9]\d{0,2}(?: \d{3}(?!\d))+(?:[.,]\d+)*`;
// All that may stand between digits belongs to the number, also what makes it none: the last piece alone would pass for a number.
const joined = String.raw`(?:(?<![\p{L}\p{N}_.)\]])\.)?\d+(?:[.,:/'’_\u00a0\u202f\u2009hmx]\d+)*(?:e[+-]?\d+)?`;
/** A dash is a minus only where no word stands before it. */
const pattern = new RegExp(String.raw`((?<![\p{L}\p{N}_)\]%-])[-−])?(${time}|${spaced}|${joined})(?:[ \u00a0\u202f]?(\p{L}+))?`, 'giu');

const decimal = /^\d*[.,]\d+$/;
const grouped = /^[1-9]\d{0,2}([.,'’_\u00a0\u202f\u2009])\d{3}(?:\1\d{3})*(?:(?!\1)[.,]\d+)?$/;

/** Every number a text may stand for: "12,000" is twelve and twelve thousand, "1.2.3" none. */
function readingsOf(text: string): number[] {
  // Nobody parts thousands and writes an exponent as well.
  const [digits, power] = text.split(/e/i) as [string, string?];
  if (/^\d+$/.test(digits)) return [Number(text)];
  const all: number[] = [];
  if (decimal.test(digits)) all.push(Number(text.replace(',', '.')));
  if (power === undefined && grouped.test(digits)) {
    const end = digits.match(/[.,]\d+$/)?.index;
    const hasRest = end !== undefined && digits[end] !== digits.match(/\D/)![0];
    const [whole, rest] = hasRest ? [digits.slice(0, end), digits.slice(end + 1)] : [digits, '0'];
    all.push(Number(`${whole.replace(/\D/g, '')}.${rest}`));
  }
  return all;
}

/** A plain space may part thousands, or two numbers. */
function readings(minus: string | undefined, text: string): number[] {
  const pieces = text.split(' ');
  return pieces.flatMap((_, from) => readingsOf(pieces.slice(from).join('')).map((one) => (minus && from === 0 ? -one : one)));
}

const units = ['ns', 'us µs μs', 'ms msec millisecond milliseconds', 's sec secs second seconds', 'm min mins minute minutes', 'h hr hrs hour hours', 'b byte bytes', 'kb', 'mb', 'gb', 'tb', 'kib', 'mib', 'gib', 'tib'].map((names) => names.split(' '));
const isTimes = (unit: string) => /^[kKMGT]$/.test(unit);

/** "12 s" is not under "17 ms", and "12k" not under "17". Of a word that is no unit we know nothing. */
function fits(printed: string, wanted: string): boolean {
  if (printed === wanted) return true;
  if (isTimes(printed) || isTimes(wanted)) return printed.toLowerCase() === 'k' && wanted.toLowerCase() === 'k';
  const [one, other] = [printed, wanted].map((unit) => units.find((names) => names.includes(unit.toLowerCase())));
  return !one || !other || one === other;
}

/** What a measure has to meet, like "< 17 ms". `unclear`: its number can be read in more than one way. */
export function targetOf(text: string): Target | 'none' | 'unclear' {
  const [, sign, rest] = text.match(/^\s*(<=|>=|<|>|=)\s*(.*)$/s) ?? [];
  const found = rest === undefined ? undefined : [...rest.matchAll(pattern)][0];
  if (!found || found.index !== 0) return 'none';
  const [than, ...others] = readings(found[1], found[2]!);
  return than === undefined || others.length > 0 ? 'unclear' : { sign: sign as Target['sign'], than, unit: found[3] ?? '' };
}

/**
 * The last number printed, as it was printed, against the target. `meets` is null when that hangs on how the number is read, or when there is
 * nothing to compare. The value read again gives the same answer, so whoever has only that can tell why.
 */
export function measured(printed: string, target: Target | null): { value: string | undefined; meets: boolean | null } {
  const found = [...printed.matchAll(pattern)].at(-1);
  if (!found) return { value: undefined, meets: null };
  const [all, minus = '', text, unit = ''] = found as unknown as [string, string | undefined, string, string | undefined];
  if (!target) return { value: minus + text, meets: null };
  if (!fits(unit, target.unit)) return unit ? { value: all, meets: null } : { value: minus + text, meets: null };
  const { sign, than } = target;
  const answers = new Set(readings(minus, text).map((is) => ({ '<': is < than, '<=': is <= than, '>': is > than, '>=': is >= than, '=': is === than })[sign]));
  return { value: minus + text, meets: answers.size === 1 ? [...answers][0]! : null };
}

/** Whether a measure failed only because nobody can say which number was meant. */
export function isUnclear({ value, target }: { value?: string; target?: string }): boolean {
  const wanted = target === undefined ? 'none' : targetOf(target);
  return value !== undefined && typeof wanted === 'object' && measured(value, wanted).meets === null;
}
