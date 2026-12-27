import { Refused } from '../goals/states.ts';

/** The data of a surface. It is never changed in place: each change makes new objects along its way and keeps the rest. */
export type Data = Readonly<Record<string, unknown>>;

export const isFields = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** `/rows/0/name` in its parts. A name alone stands for a field at the top. */
export function partsOf(pointer: string): string[] {
  const parts = (pointer.startsWith('/') ? pointer.slice(1) : pointer).split('/').map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
  if (parts.length > 32 || parts.some((part) => part === '' || part === '__proto__'))
    throw new Refused('surface-path', `"${pointer.slice(0, 200)}" is no path into the data. Write one like "/rows/0/name", or "/ms/-" for the end of a list.`);
  return parts;
}

export const pointerOf = (parts: string[]) => parts.map((part) => `/${part.replaceAll('~', '~0').replaceAll('/', '~1')}`).join('');

/** Whether `path` is `above` or lies in it. */
export const isIn = (path: string, above: string) => path === above || path.startsWith(`${above}/`);

export function read(data: unknown, pointer: string): unknown {
  let value = data;
  for (const part of partsOf(pointer)) {
    if (typeof value !== 'object' || value === null || !Object.hasOwn(value, part)) return undefined;
    value = (value as Record<string, unknown>)[part];
  }
  return value;
}

export interface Changed {
  data: Data;
  /** Where something is different now: the whole list when one of its entries went away. Null: nowhere. */
  at: string | null;
  /** The entry that went out of the list `at`; those behind it moved up. */
  cut?: number;
}

/** Puts `value` at the place, null takes away what is there. What is on the way and missing is made. */
export function put(data: Data, pointer: string, value: unknown): Changed {
  const parts = partsOf(pointer);
  if (value === null && read(data, pointer) === undefined) return { data, at: null };
  const way: string[] = [];
  let cut: number | undefined;

  function step(node: unknown, depth: number): unknown {
    const part = parts[depth]!;
    const isLast = depth === parts.length - 1;
    if (Array.isArray(node) || (node === undefined && part === '-')) {
      const list = (node ?? []) as unknown[];
      const index = part === '-' ? list.length : /^(0|[1-9]\d{0,8})$/.test(part) ? Number(part) : NaN;
      if (!(index <= list.length))
        throw new Refused('surface-path', `${pointerOf(parts.slice(0, depth))} is a list of ${list.length}: it goes by numbers up to there, or "-" for its end, not by "${part}".`);
      if (isLast && value === null) {
        cut = index;
        return list.toSpliced(index, 1);
      }
      way.push(String(index));
      const copy = list.slice();
      copy[index] = isLast ? value : step(list[index], depth + 1);
      return copy;
    }
    const fields = isFields(node) ? node : {};
    way.push(part);
    if (isLast && value === null) {
      const { [part]: _, ...rest } = fields;
      return rest;
    }
    return { ...fields, [part]: isLast ? value : step(Object.hasOwn(fields, part) ? fields[part] : undefined, depth + 1) };
  }

  const next = step(data, 0) as Data;
  return { data: next, at: pointerOf(way), ...(cut !== undefined && { cut }) };
}
