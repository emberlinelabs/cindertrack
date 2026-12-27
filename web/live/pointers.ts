/** Places in the data of a surface, as the core writes them: `/rows/0/name`. */

const namesOf = (pointer: string) => pointer.split('/').slice(1).map((name) => name.replaceAll('~1', '/').replaceAll('~0', '~'));

export function read(data: unknown, pointer: string): unknown {
  return namesOf(pointer).reduce((at, name) => (typeof at === 'object' && at !== null && Object.hasOwn(at, name) ? (at as Record<string, unknown>)[name] : undefined), data);
}

/** New objects along the way to the place and the same ones everywhere else, so that only what changed is drawn again. Null takes away. */
export function put(data: unknown, pointer: string, value: unknown): unknown {
  const set = (at: unknown, [name, ...rest]: string[]): unknown => {
    if (name === undefined) return value;
    const next = Array.isArray(at) ? at.slice() : typeof at === 'object' ? { ...at } : {};
    if (rest.length === 0 && value === null) delete (next as Record<string, unknown>)[name];
    else Object.assign(next, { [name]: set((at as Record<string, unknown> | undefined)?.[name], rest) });
    return next;
  };
  return set(data ?? {}, namesOf(pointer));
}

/** Whether one of them lies in the other, or they are the same. */
export const touch = (one: string, other: string): boolean => one === other || one.startsWith(`${other}/`) || other.startsWith(`${one}/`);
