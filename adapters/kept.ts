import path from 'node:path';

import { keptMark, type Act, type Ask } from '../protocol/events.ts';
import { idOf } from './brings.ts';
import { realPlace } from './guarded.ts';

/**
 * A yes "for this project" that we keep ourselves, for exactly what was asked. Agents keep rules of their own after an "always", which may
 * reach further than anybody was told: for `mkdir a && echo b >> c` one kept every `mkdir` and every `echo`, in every chat. So an agent that
 * does not name its rule in full hears "once" each time, and the same words are answered here.
 */
type Choice = Extract<Ask, { kind: 'permission' }>['choices'][number];

/** More than one command, or more than a command: whatever is allowed of it has to be all of it. */
export const isCompound = (command: string): boolean => /[;&|<>`\n]|\$\(/.test(command);

/** Fields that say something about a call and change nothing of it. */
const talk = ['description', 'title', 'timeout'];

/**
 * Null for an act that has no words of its own that say all of it: a change is for the mode that lets an agent edit. `input` is what the agent
 * gave with the call: a field we do not know makes it another one. `extra`: fields to be seen with the words, such as one that leaves the sandbox.
 */
export function keptFor(act: Act, input: Record<string, unknown>, { folder, extra = [], reason }: { folder: string; extra?: readonly (readonly [string, unknown])[]; reason?: string }): Choice | null {
  const words = act.kind === 'run' ? act.command : act.kind === 'fetch' ? act.address : act.kind === 'read' ? act.path : act.kind === 'other' && Object.keys(input).length > 0 ? `${act.name} ${JSON.stringify(input)}` : '';
  if (!words.trim()) return null;
  // The chat may work in a folder of its own, where the same words mean the same.
  const real = (place: string) => realPlace(path.resolve(folder, place)) ?? path.resolve(folder, place);
  const way = act.kind === 'run' && act.folder ? path.relative(real('.'), real(act.folder)) : '';
  const place = way === '..' || way.startsWith(`..${path.sep}`) ? real((act as { folder: string }).folder) : way;
  const own = new Set([...talk, ...(reason ? [reason] : []), 'command', 'cmd', 'cwd', 'workdir', 'CommandLine', 'Cwd']);
  const rest = Object.entries(input).filter(([name, value]) => value !== undefined && !(own.has(name) && (act.kind === 'run' || talk.includes(name) || name === reason))).sort(([a], [b]) => (a < b ? -1 : 1));
  const seen = extra.map(([name, value]) => `${name}: ${String(value)}`);
  return {
    id: `${keptMark}${idOf(act.kind, words, place, rest)}`, allows: true, lasts: 'project',
    rule: [words, ...(place ? [`cwd: ${place}`] : []), ...seen].join('\n'),
  };
}
