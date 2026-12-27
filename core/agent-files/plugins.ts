import { execFile } from 'node:child_process';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Fields, Json, Plugin, PluginPlace } from '../../adapters/places.ts';
import { isFields } from '../../adapters/server-forms.ts';
import type { z } from 'zod';
import type { PluginLine, PluginRunWishSchema, SideName } from '../../protocol/agent-files.ts';
import type { Brought } from '../../protocol/trust.ts';
import { asWord } from '../agent-versions.ts';
import { plain } from '../plain.ts';
import { Refusal } from '../refusal.ts';
import { openSettings, saveSettings, type Desk } from './desk.ts';
import { partOf } from './places.ts';
import { change, valueAt } from './settings-text.ts';
import { namesIn } from './texts.ts';

/** Plugins of the agents: listed, and switched on and off. By the agent's own command where it has one, else in its settings. */

/** What a program prints. Rejects when it fails or takes longer than half a minute. */
export type RunProgram = (program: string, words: string[], folder: string) => Promise<string>;

export const runProgram =
  (environment: NodeJS.ProcessEnv): RunProgram =>
  (program, words, folder) =>
    new Promise((resolve, reject) =>
      execFile(program, words, { cwd: folder, env: environment, timeout: 30_000, maxBuffer: 16 * 1024 * 1024 }, (error, out, said) =>
        error ? reject(new Refusal(409, 'failed', plain(said || out, 400) || 'The agent did not answer.')) : resolve(out),
      ),
    );

const rowsOf = (value: unknown): [string, unknown][] => (typeof value === 'object' && value !== null ? Object.entries(value) : []);

async function read(desk: Desk, place: PluginPlace, run: RunProgram): Promise<{ plugin: Plugin; canSwitch: boolean }[]> {
  if (place.kind === 'settings') {
    return rowsOf(valueAt(openSettings(desk, place).value, place.at)).flatMap(([key, row]) => {
      const plugin = place.read(key, row);
      return plugin ? [{ plugin, canSwitch: plugin.on !== null && place.turn(row, !plugin.on) !== null }] : [];
    });
  }
  const { world, project } = desk.look;
  const program = place.program(world.environment);
  if (!program) return [];
  const printed: unknown = JSON.parse(await run(program, place.list, project ?? world.home));
  return (Array.isArray(printed) ? printed : []).filter(isFields).flatMap((row: Fields) => {
    const plugin = place.read(row);
    return plugin ? [{ plugin, canSwitch: plugin.on !== null }] : [];
  });
}

/** Each agent is asked by itself: one that does not answer does not cost the others. */
export async function listPlugins(desk: Desk, run: RunProgram): Promise<{ plugins: PluginLine[]; troubles: { agent: string; text: string }[] }> {
  const parts = desk.look.parts.filter(({ at }) => at.plugins);
  const answers = await Promise.allSettled(parts.map(({ at }) => read(desk, at.plugins!, run)));
  const plugins: PluginLine[] = [];
  const troubles: { agent: string; text: string }[] = [];
  for (const [index, answer] of answers.entries()) {
    const { agent, side } = parts[index]!;
    if (answer.status === 'rejected') troubles.push({ agent: agent.id, text: answer.reason instanceof Refusal ? answer.reason.text : 'The agent did not answer.' });
    else
      for (const { plugin, canSwitch } of answer.value) {
        const { folder, ...rest } = plugin;
        plugins.push({ ...rest, agent: agent.id, side, canSwitch, skills: folder ? namesIn(path.join(folder, 'skills')) : [] });
      }
  }
  return { plugins, troubles };
}

/** What brings one in, up to date or away, as a line for a terminal. */
export async function pluginLine(desk: Desk, { agent, side, act, name, scope }: Omit<z.infer<typeof PluginRunWishSchema>, 'project'>, run: RunProgram): Promise<{ label: string; line: string }> {
  const part = partOf(desk.look, agent, side);
  const { pluginActs: acts, plugins: place } = part.at;
  if (!acts || (act === 'source' && !acts.source)) throw new Refusal(409, 'cannot', 'This agent has no command for that.');
  // It would be taken for an option of the command.
  if (name.startsWith('-')) throw new Refusal(400, 'bad-name', `"${name}" cannot be the name of a plugin.`);
  if (act === 'update' || act === 'remove') {
    const found = place && (await read(desk, place, run)).find(({ plugin }) => plugin.id === name && plugin.scope === scope);
    if (!found) throw new Refusal(404, 'not-found', 'There is no such plugin.');
  }
  const words = act === 'add' ? acts.add(name) : act === 'source' ? acts.source!.add(name) : acts[act]({ id: name, scope });
  return { label: part.agent.label, line: [acts.program, ...words].map(asWord).join(' ') };
}

/**
 * Which of all that is new in a project once `turnPlugin` is through was turned by it: the row as it was, but for this one plugin. Undefined where
 * no command runs: then nobody else had the time.
 */
export function turnOnly(desk: Desk, { agent, side, id }: { agent: string; side: SideName; id: string }, on: boolean): ((one: Brought, before: readonly Brought[]) => boolean) | undefined {
  if (partOf(desk.look, agent, side).at.plugins?.kind !== 'command') return undefined;
  const parted = (runs = '{}') => {
    try {
      const { [id]: its = false, ...others } = JSON.parse(runs);
      return { its, others };
    } catch {
      return null;
    }
  };
  return (one, before) => {
    const now = parted(one.runs);
    const was = parted(before.find((row) => row.agent === one.agent && row.file === one.file && row.name === one.name)?.runs);
    return now !== null && was !== null && now.its === on && isDeepStrictEqual(now.others, was.others);
  };
}

export async function turnPlugin(desk: Desk, spot: { agent: string; side: SideName; id: string; scope: string | null }, on: boolean, run: RunProgram): Promise<void> {
  const { plugins: place } = partOf(desk.look, spot.agent, spot.side).at;
  // Only one that is in the list is ever given to a command.
  const found = place && (await read(desk, place, run)).find(({ plugin }) => plugin.id === spot.id && plugin.scope === spot.scope);
  if (!found) throw new Refusal(404, 'not-found', 'There is no such plugin.');
  if (found.plugin.on === on) return;
  if (!found.canSwitch) throw new Refusal(409, 'cannot', 'This plugin cannot be switched from here.');
  if (place.kind === 'command') {
    const { world, project } = desk.look;
    await run(place.program(world.environment)!, place.turn(found.plugin, on), project ?? world.home);
    return;
  }
  const settings = openSettings(desk, place);
  const rows = valueAt(settings.value, place.at);
  const [key, row] = rowsOf(rows).find(([name, one]) => place.read(name, one)?.id === spot.id)!;
  saveSettings(desk, place, settings, (text) => change(place.format, text, [...place.at, Array.isArray(rows) ? Number(key) : key], place.turn(row, on) as Json));
}
