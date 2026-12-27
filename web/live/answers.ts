import { useCallback, useSyncExternalStore } from 'react';
import type { z } from 'zod';
import type { Topic } from '../../protocol/wire.ts';
import { ask } from './ask.ts';

interface Kept {
  value: unknown;
  error: Error | null;
  /** Counts what was asked and put: an answer that comes after something newer is thrown away. */
  turn: number;
  load(): void;
  /** What a component is given; another object only when something in it has changed. */
  shown: { value: unknown; error: Error | null };
  listeners: Set<() => void>;
  /** Of the page before this one, and nobody has looked at it yet. */
  isOld?: boolean;
}
const all = new Map<string, Kept>();

function keep(where: string, shape: z.ZodType): Kept {
  const known = all.get(where);
  if (known && !known.isOld) return known;
  // An error leaves what is old: it is all there is.
  const kept: Kept = Object.assign(known ?? { value: null, error: null, turn: 0, shown: { value: null, error: null }, listeners: new Set<() => void>() }, { load, isOld: false });
  if (known) {
    const read = shape.safeParse(known.value);
    Object.assign(kept, read.success ? { value: read.data, shown: { value: read.data, error: null } } : { value: null, shown: { value: null, error: null } });
  }
  all.set(where, kept);
  return kept;

  function load(): void {
    const turn = ++kept.turn;
    const isMeant = () => kept.turn === turn;
    ask(shape, where).then((value) => isMeant() && show(kept, { value, error: null }), (error: Error) => isMeant() && show(kept, { value: kept.value, error }));
  }
}

function show(kept: Kept, { value, error }: Kept['shown']): void {
  Object.assign(kept, { value, error, shown: { value, error } });
  for (const listener of kept.listeners) listener();
}

/** What `GET` at this address answers: asked once for all who show it, and again when the core says that it has changed. Null: nothing is asked yet. */
export function useAnswer<T extends z.ZodType>(shape: T, where: string | null): { value: z.infer<T> | null; error: Error | null; again(): void } {
  const kept = keep(where ?? '', shape);
  const subscribe = useCallback(
    (listener: () => void) => {
      if (where === null) return () => {};
      if (kept.turn === 0) kept.load();
      kept.listeners.add(listener);
      return () => void kept.listeners.delete(listener);
    },
    [kept, where],
  );
  const { value, error } = useSyncExternalStore(subscribe, () => kept.shown);
  return { value: value as z.infer<T> | null, error, again: kept.load };
}

/** Asks for what the first picture cannot do without, before anything is there to show it. Once `openLive` was called, which forgets all. */
export function askAhead(shape: z.ZodType, where: string): void {
  const kept = keep(where, shape);
  if (kept.turn === 0) kept.load();
}

/** What this device kept: shown until the core has answered, for which it is asked as ever. */
export function startAnswer(where: string, value: unknown): void {
  const kept: Kept = { value, error: null, turn: 0, load: () => {}, shown: { value, error: null }, listeners: new Set(), isOld: true };
  all.set(where, kept);
}

/** What is known now, for one who changes it; a component shows `useAnswer`. */
export const answerNow = (where: string): unknown => all.get(where)?.value ?? null;

/** The answer of a `POST` that says the same as `GET` would now. */
export function putAnswer(where: string, value: unknown): void {
  const kept = all.get(where);
  if (!kept) return;
  kept.turn++;
  show(kept, { value, error: null });
}

/** `agent-files`: the core does not watch those, so only a change of our own says so. */
export function answersChanged(topics: (Topic | 'agent-files')[]): void {
  for (const [where, kept] of all) {
    if (!topics.some((topic) => new RegExp(`^/api/(?:machines/[^/]+/)?${topic}\\b`).test(where))) continue;
    if (kept.listeners.size > 0) kept.load();
    // Nobody looks: asked again by whoever looks next.
    else all.delete(where);
  }
}

/** Signed out, or another core. */
export const forgetAnswers = (): void => all.clear();
