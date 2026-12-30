import { readFileSync, statSync } from 'node:fs';

import type { Act, FileChange } from '../protocol/events.ts';
import { differenceOf } from '../protocol/two-texts.ts';

/** What a request to change a file shows: the lines as they will stand there, with those around them, and nothing twice. */

const most = 64 * 1024;
const largest = 2 * 1024 * 1024;

/** The text of a file as it is now; null: there is none; undefined: it is there and is not shown (a picture, too large, no file). */
export function textOf(place: string): string | null | undefined {
  try {
    const known = statSync(place);
    const text = known.isFile() && known.size <= largest ? readFileSync(place, 'utf8') : '\0';
    return text.includes('\0') ? undefined : text;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : undefined;
  }
}

/** `next` makes the new text of the old one; null: it cannot, and then neither is it known what will come of the file. */
export function changeOnDisk(place: string, next: (before: string) => string | null): Omit<FileChange, 'path'> | null {
  const before = textOf(place);
  const after = before === undefined ? null : next(before ?? '');
  return after === null ? null : changeOf(before ?? null, after);
}

/** What stands between two texts of a file. `before` null: it is new. */
export function changeOf(before: string | null, after: string): Omit<FileChange, 'path'> {
  const lines = differenceOf(before ?? '', after).split('\n');
  const count = (sign: string) => lines.filter((line) => line.startsWith(sign)).length;
  const diff = lines.join('\n');
  return { how: before === null ? 'new' : 'edit', diff: diff.length > most ? diff.slice(0, diff.lastIndexOf('\n', most)) : diff, added: count('+'), removed: count('-') };
}

const textsIn = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : typeof value === 'number' ? [String(value)] : value !== null && typeof value === 'object' ? Object.values(value).flatMap(textsIn) : [];

/** There is a difference, and it was not cut. */
const isWhole = ({ diff = '', added = 0, removed = 0 }: FileChange) => diff !== '' && diff.split('\n').filter((line) => /^[+-]/.test(line)).length >= added + removed;

/**
 * The fields of a call without those that its change shows already: the paths, and texts whose every line stands in the difference. `texts`: the
 * names of those that hold what the file has before or afterwards; a line that stays as it is may be missing in the difference.
 */
export function withoutShown(act: Act, input: Record<string, unknown>, texts: readonly string[] = []): Record<string, unknown> {
  if (act.kind !== 'change' || !act.files.every(isWhole)) return input;
  const lines = act.files.flatMap(({ diff = '' }) => diff.split('\n').map((line) => line.slice(1)));
  const isShown = (text: string) =>
    act.files.some(({ path }) => path === text || path.endsWith(`/${text}`)) || text.split('\n').every((part) => lines.some((line) => line.includes(part)));
  // A yes or no by itself, such as "all places", says something no difference does.
  return Object.fromEntries(Object.entries(input).filter(([name, value]) => typeof value === 'boolean' || typeof value === 'number' || !(texts.includes(name) || textsIn(value).every(isShown))));
}
