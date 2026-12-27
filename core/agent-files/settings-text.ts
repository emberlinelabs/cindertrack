import { isDeepStrictEqual } from 'node:util';
import type { Json } from '../../adapters/places.ts';
import { isFields } from '../../adapters/server-forms.ts';
import { putJson, readJson } from './json-text.ts';
import { putToml, readToml } from './toml-text.ts';

/** Settings of other programs, changed as a person would: one value, in its place, and nothing else. */

export { BrokenText } from './broken-text.ts';
export type Format = 'json' | 'toml';
/** Names, and places in lists. The place behind the last one adds. */
export type Way = (string | number)[];

export const readSettings = (format: Format, text: string): unknown => (format === 'json' ? readJson(text) : readToml(text));
/** Undefined takes it away. What is missing on the way is made. */
export const put = (format: Format, text: string, way: Way, value: Json | undefined): string => (format === 'json' ? putJson : putToml)(text, way, value);

export const valueAt = (value: unknown, way: Way): unknown =>
  way.reduce<unknown>((inside, name) => (typeof inside === 'object' && inside !== null && Object.hasOwn(inside, name) ? (inside as Record<string | number, unknown>)[name] : undefined), value);

/** As `put`, but only what is different inside the value is written, so that the comments between stay. */
export function change(format: Format, text: string, way: Way, value: Json): string {
  const before = valueAt(readSettings(format, text), way);
  if (isDeepStrictEqual(before, value)) return text;
  if (isFields(before) && isFields(value)) {
    let next = text;
    for (const name of Object.keys(before)) if (!Object.hasOwn(value, name)) next = put(format, next, [...way, name], undefined);
    for (const [name, one] of Object.entries(value)) next = change(format, next, [...way, name], one as Json);
    return next;
  }
  // Elsewhere in a list a comment would end up beside another row.
  const isLonger = Array.isArray(before) && Array.isArray(value) && value.length >= before.length && (value.length === before.length || before.every((one, index) => isDeepStrictEqual(one, value[index])));
  if (isLonger) return (value as Json[]).reduce<string>((next, one, index) => change(format, next, [...way, index], one), text);
  return put(format, text, way, value);
}
