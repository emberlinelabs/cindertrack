/**
 * `find` and `models` of an adapter ask the same program one after the other. The first begins and leaves its answer here, and the second takes
 * it: so the program is started once and not twice. An answer is taken once and only for a moment; later the program is asked anew.
 */
export function heardOnce<T>(keptFor = 60_000) {
  const left = new Map<string, { at: number; answer: Promise<T> }>();
  const keyOf = (environment: NodeJS.ProcessEnv) => JSON.stringify(Object.entries(environment).sort(([a], [b]) => (a < b ? -1 : 1)));
  return {
    leave(environment: NodeJS.ProcessEnv, answer: Promise<T>): void {
      // Whoever takes it hears of a mistake; where nobody does, nobody needs to.
      answer.catch(() => {});
      left.set(keyOf(environment), { at: Date.now(), answer });
    },
    take(environment: NodeJS.ProcessEnv): Promise<T> | null {
      const key = keyOf(environment);
      const found = left.get(key);
      left.delete(key);
      return found && Date.now() - found.at < keptFor ? found.answer : null;
    },
  };
}
