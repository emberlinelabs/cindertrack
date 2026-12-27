import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

import type { Binding } from '../../protocol/surfaces.ts';
import { Refused } from '../goals/states.ts';
import type { BindingRow } from '../store/surfaces.ts';
import { sentence } from './catalog.ts';
import { inside } from './inside.ts';
import { partsOf, pointerOf } from './pointers.ts';

/** What a surface has the core do: a source writes into the data at `path`, an action (`path` null) waits for a press. */
export type Bound = Pick<Binding, 'id' | 'label' | 'does' | 'path'>;

const words = z.string().trim().min(1).max(4000);
const label = z.string().trim().min(1).max(200).optional();
const forms = {
  source: [
    z.strictObject({ command: words, every: z.number().min(1).max(86_400).optional(), label }),
    z.strictObject({ file: words, label }),
    z.strictObject({ state: z.enum(['goals', 'chats', 'git', 'plan']), label }),
  ],
  action: [z.strictObject({ command: words, label }), z.strictObject({ open: words, label }), z.strictObject({ goal: words, label })],
};
const how = {
  source: 'a command as text, {"command", "every": seconds}, {"file"} or {"state": "goals", "chats", "git" or "plan"}',
  action: 'a command as text, {"command", "label"}, {"open": file} or {"goal": what is wished for}',
};
const most = 50;

type Written = { command: string; every?: number } | { file: string } | { state: 'goals' | 'chats' | 'git' | 'plan' } | { open: string } | { goal: string };

function doesOf(its: Written): Binding['does'] {
  if ('command' in its) return { type: 'command', command: its.command, ...(its.every !== undefined && { every: its.every }) };
  if ('file' in its) return { type: 'file', path: its.file };
  if ('state' in its) return { type: 'state', of: its.state };
  if ('open' in its) return { type: 'open-file', path: its.open };
  return { type: 'begin-goal', wish: its.goal };
}

/** The words a person agrees to; null: nothing has to be agreed to. */
export const wordsOf = (does: Binding['does']): string | null => (does.type === 'command' ? does.command : does.type === 'begin-goal' ? does.wish : null);

/** What was written under `sources` or `actions`, by id; null takes one away. One that is wrong is left out and named. */
export function readBindings(kind: 'source' | 'action', given: Record<string, unknown>, folder: string, faults: string[]): Map<string, Bound | null> {
  const read = (name: string, value: unknown): [string, Bound | null] => {
    const path = kind === 'source' ? pointerOf(partsOf(name)) : null;
    if (path === null && !/^[\p{L}\p{N}_][\p{L}\p{N}_ .-]{0,99}$/u.test(name)) throw new Refused('surface-binding', `The action "${name.slice(0, 100)}" needs a plain name, such as "test".`);
    const id = path ?? name;
    if (value === null) return [id, null];
    const its = typeof value === 'string' ? { command: value } : value;
    const form = forms[kind].map((one) => one.safeParse(its)).find((one) => one.success);
    if (!form) throw new Refused('surface-binding', `The ${kind} "${name}" has to be ${how[kind]}.`);
    const written = form.data as Written & { label?: string };
    const does = doesOf(written);
    if ('path' in does) inside(folder, does.path);
    return [id, { id, label: written.label ?? (kind === 'action' ? name : (wordsOf(does) ?? name)), does, path }];
  };
  const good = Object.entries(given).flatMap(([name, value]) => {
    try {
      return [read(name, value)];
    } catch (error) {
      faults.push(sentence(error));
      return [];
    }
  });
  return new Map(good);
}

function writtenOf(does: Binding['does']): Written {
  switch (does.type) {
    case 'command':
      return { command: does.command, ...(does.every !== undefined && { every: does.every }) };
    case 'file':
      return { file: does.path };
    case 'state':
      return { state: does.of };
    case 'open-file':
      return { open: does.path };
    case 'begin-goal':
      return { goal: does.wish };
  }
}

/** Back to how an agent writes them. */
export const writeBindings = (bindings: Bound[], kind: 'source' | 'action'): Record<string, unknown> =>
  Object.fromEntries(bindings.filter(({ path }) => (path === null) === (kind === 'action')).map(({ id, label, does }) => [id, { ...writtenOf(does), label }]));

/**
 * The bindings a surface has from now on. What was agreed to stays agreed as long as it is the same to the last sign, and for a press only under the
 * label it had: a button "Publish" that reads "Show the results" from now on asks again. `isRedrawn`: a page has other words, and nobody but its agent
 * can say what stands on its buttons, so each of them counts as having another label. `agreedAt`: for one the person agreed to with the project it
 * came with.
 */
export function settle(surfaceId: string, bounds: Bound[], before: BindingRow[], isRedrawn = false, agreedAt: (bound: Bound) => number | null = () => null): BindingRow[] {
  if (bounds.length > most) throw new Refused('surface-binding', `A surface can have ${most} sources and actions together, not ${bounds.length}.`);
  return bounds.map((bound) => {
    const reads = (row: BindingRow) => bound.path !== null || (row.label === bound.label && !isRedrawn);
    const same = before.find((row) => row.id === bound.id && isDeepStrictEqual(row.does, bound.does));
    if (same) return { ...same, ...bound, ...(wordsOf(bound.does) !== null && same.agreedAt !== null && !reads(same) && { state: 'asked', agreedAt: null }) };
    // A command agreed to for a press must not begin to run by itself.
    const agreed = before.find((row) => row.agreedAt !== null && (row.path === null) === (bound.path === null) && isDeepStrictEqual(row.does, bound.does) && reads(row));
    const at = agreed?.agreedAt ?? agreedAt(bound);
    const isFree = wordsOf(bound.does) === null || at !== null;
    return { surfaceId, ...bound, state: isFree ? 'resting' : 'asked', agreedAt: at, ran: null };
  });
}
