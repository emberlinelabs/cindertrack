const known = new Map<string, Promise<unknown>>();

/** A page asks again after each change in the folder, and what follows from commits and files by their ids is always the same. `key` has to name all of them. */
export function knownBy<T>(key: string, make: () => Promise<T>): Promise<T> {
  const found = (known.get(key) as Promise<T> | undefined) ?? make();
  known.delete(key);
  known.set(key, found);
  found.catch(() => known.delete(key));
  if (known.size > 500) known.delete(known.keys().next().value!);
  return found;
}
