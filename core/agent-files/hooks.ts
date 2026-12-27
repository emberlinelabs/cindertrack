import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

import type { Fields, HookPlace, Json, SettingsFile } from '../../adapters/places.ts';
import { isFields } from '../../adapters/server-forms.ts';
import type { SideName, Trouble } from '../../protocol/agent-files.ts';
import { HookSpotSchema, type HookLine, type Hooks, type HookSpot, type HookTried, type HookWish } from '../../protocol/hooks.ts';
import { newId } from '../../protocol/ids.ts';
import { lineOf as asLine } from '../../protocol/shell-words.ts';
import { run, RunError } from '../git/run.ts';
import { writePrivate } from '../private-file.ts';
import { Refusal } from '../refusal.ts';
import { openSettings, saveSettings, type Desk } from './desk.ts';
import { changed } from './disk.ts';
import { partOf } from './places.ts';
import { hide, reveal, withoutSecrets } from './secrets.ts';
import { put, readSettings, valueAt } from './settings-text.ts';

/** Hooks of the agents that have them. All keep them alike: for each event groups with a pattern, and in each group what is run. */

const key = randomBytes(32);
const versionOf = (matcher: string, hook: unknown) => createHmac('sha256', key).update(JSON.stringify([matcher, hook])).digest('hex').slice(0, 32);

const ParkedSchema = z.object({ id: z.string(), agent: z.string(), side: z.enum(['person', 'project']), file: z.string(), event: z.string(), set: z.string().optional(), matcher: z.string(), hook: z.record(z.string(), z.unknown()) });
type Parked = z.infer<typeof ParkedSchema>;

/** Neither agent can leave one hook out and keep it. So one that is switched off waits here, as it stood, in a file nobody but the person can read. */
function parkedIn({ look }: Desk) {
  const file = path.join(look.world.data, 'agent-files/hooks-off.json');
  const read = (): Parked[] => z.array(ParkedSchema).parse(JSON.parse(existsSync(file) ? readFileSync(file, 'utf8') : '[]'));
  const list = (): Parked[] => {
    try {
      return read();
    } catch {
      return [];
    }
  };
  /** Nowhere else do they stand, so a file that cannot be read is not written over. */
  const change = (next: (all: Parked[]) => Parked[]): void => {
    let all: Parked[];
    try {
      all = read();
    } catch {
      throw new Refusal(409, 'broken-file', 'This file cannot be read.');
    }
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writePrivate(file, next(all));
  };
  return {
    list,
    add: (one: Parked): void => change((all) => [...all, one]),
    drop: (id: string): void => change((all) => all.filter((one) => one.id !== id)),
  };
}

const placeOf = ({ look }: Desk, agent: string, side: SideName): HookPlace => partOf(look, agent, side).at.hooks ?? no('This agent has no hooks.');
const no = (text: string): never => {
  throw new Refusal(409, 'cannot', text);
};
const at = 'hooks';

interface Found {
  spot: Omit<HookSpot, 'agent' | 'side' | 'place'>;
  matcher: string;
  hook: Fields;
}
function hooksIn(value: unknown, { isNamed }: Pick<HookPlace, 'isNamed'> = {}): Found[] {
  if (isNamed) return Object.entries(isFields(value) ? value : {}).flatMap(([set, events]) => eventsIn(events).map((one) => ({ ...one, spot: { ...one.spot, set } })));
  return eventsIn(valueAt(value, [at]));
}
const eventsIn = (events: unknown): Found[] =>
  Object.entries(isFields(events) ? events : {}).flatMap(([event, groups]) =>
    (Array.isArray(groups) ? groups : []).flatMap((group: unknown, index): Found[] => {
      if (!isFields(group)) return [];
      if (!Array.isArray(group.hooks)) return 'command' in group ? [{ spot: { event, group: index, index: 0 }, matcher: '', hook: group }] : [];
      const matcher = typeof group.matcher === 'string' ? group.matcher : '';
      return group.hooks.flatMap((hook: unknown, one): Found[] => (isFields(hook) ? [{ spot: { event, group: index, index: one }, matcher, hook }] : []));
    }));
const rootOf = ({ set }: Pick<Found['spot'], 'set'>): string => set ?? at;
/** The way to what is run. Without a group it stands at the event itself. */
const wayTo = (value: unknown, spot: Found['spot']): (string | number)[] => {
  const group = [rootOf(spot), spot.event, spot.group];
  return Array.isArray(valueAt(value, [...group, 'hooks'])) ? [...group, 'hooks', spot.index] : group;
};

/** Of a name that its file switches off, `enabled: false`: it is off where it stands. */
const muted = 'muted:';
const MutedSchema = HookSpotSchema.required({ set: true });
const spotOfMuted = (id: string | null) => (id?.startsWith(muted) ? MutedSchema.parse(JSON.parse(id.slice(muted.length))) : null);

const own = ['type', 'command', 'args', 'timeout'];
const secretsOf = ({ command, args }: Fields) => ({ args: [String(command ?? ''), ...(Array.isArray(args) ? args.map(String) : [])] });
/** What a person reads in its place. Of a kind we do not know all of it, so that nothing runs unseen. */
function lineFor(hook: Fields): string {
  if (hook.type !== 'command' && hook.type !== undefined) {
    const { type: _, timeout: __, ...rest } = hook;
    return hide({ args: [String(rest.prompt ?? rest.url ?? rest.tool ?? JSON.stringify(rest))] }).shown.args![0]!;
  }
  const [command = '', ...args] = hide(secretsOf(hook)).shown.args!;
  return args.length > 0 ? asLine([command, ...args]) : command;
}

export function listHooks(desk: Desk): Hooks {
  const hooks: HookLine[] = [];
  const troubles: Trouble[] = [];
  const agents: Hooks['agents'] = [];
  const parked = parkedIn(desk).list();
  for (const { agent, side, at: { hooks: its } } of desk.look.parts) {
    if (!its) continue;
    let allOff: string | null = null;
    for (const { file, format, at: way, value } of its.allOff) {
      try {
        if (isDeepStrictEqual(valueAt(openSettings(desk, { file, format }).value, way), value)) allOff ??= file;
      } catch {
        // The file is told of below, if it holds hooks.
      }
    }
    agents.push({ agent: agent.id, side, file: its.files[0]!.file, events: its.events.map(({ name, matches }) => ({ name, matches })), allOff, asksWith: its.asksWith ?? null });
    for (const [place, one] of its.files.entries()) {
      const lineOf = (event: string, matcher: string, hook: Fields, where: Pick<HookLine, 'spot' | 'id'>): HookLine => ({
        agent: agent.id, side, file: one.file, event, matcher, kind: typeof hook.type === 'string' ? hook.type : 'command', line: lineFor(hook), timeout: typeof hook.timeout === 'number' ? hook.timeout : null,
        version: versionOf(matcher, hook), ...where, more: Object.keys(hook).filter((name) => !own.includes(name)),
      });
      let there: Found[] = [];
      try {
        const { value } = openSettings(desk, one);
        there = hooksIn(value, its);
        hooks.push(...there.map(({ spot, matcher, hook }) => {
          const where: HookSpot = { agent: agent.id, side, place, ...spot };
          const isOff = spot.set !== undefined && valueAt(value, [spot.set, 'enabled']) === false;
          return lineOf(spot.event, matcher, hook, isOff ? { spot: null, id: muted + JSON.stringify(where) } : { spot: where, id: null });
        }));
      } catch (error) {
        const { text, more } = error instanceof Refusal ? error : new Refusal(409, 'broken-file', 'This file cannot be read.');
        troubles.push({ agent: agent.id, side, file: one.file, line: typeof more.line === 'number' ? more.line : null, text });
      }
      // One that stands in the file too was put back by hand, or its switching off was cut short.
      const isBack = ({ event, matcher, hook }: Parked) => there.some((its) => its.spot.event === event && its.matcher === matcher && isDeepStrictEqual(its.hook, hook));
      hooks.push(...parked.filter((off) => off.agent === agent.id && off.side === side && off.file === one.file && !isBack(off)).map((off) => lineOf(off.event, off.matcher, off.hook, { spot: null, id: off.id })));
    }
  }
  return { hooks, troubles, agents };
}

function openHook(desk: Desk, spot: HookSpot, version: string) {
  const place = placeOf(desk, spot.agent, spot.side);
  const file = place.files[spot.place] ?? no('This agent has no hooks.');
  const settings = openSettings(desk, file);
  const found = hooksIn(settings.value, place).find(({ spot: its }) => its.set === spot.set && its.event === spot.event && its.group === spot.group && its.index === spot.index);
  if (!found || versionOf(found.matcher, found.hook) !== version) throw changed();
  return { file, settings, ...found };
}

const groupsIn = (format: SettingsFile['format'], text: string, event: string, root = at): Fields[] => {
  const groups = valueAt(readSettings(format, text), [root, event]);
  return Array.isArray(groups) ? groups.map((one) => (isFields(one) ? one : {})) : [];
};

/** Takes it out, and what is empty then. */
function without(format: SettingsFile['format'], text: string, spot: Found['spot']): string {
  const { event, group, set } = spot;
  const root = rootOf(spot);
  const way = wayTo(readSettings(format, text), spot);
  const isAlone = way.length === 3;
  let next = isAlone ? text : put(format, text, way, undefined);
  const groups = groupsIn(format, next, event, root);
  // TOML has no empty list of tables: there it is gone already.
  const left = groups[group]?.hooks;
  if (!isAlone && Array.isArray(left) && left.length > 0) return next;
  next = put(format, next, groups.length === 1 ? [root, event] : [root, event, group], undefined);
  // A name without an event says nothing any more.
  const events = set !== undefined && valueAt(readSettings(format, next), [set]);
  return isFields(events) && Object.keys(events).every((name) => name === 'enabled') ? put(format, next, [set as string], undefined) : next;
}

/** Of an agent that names its hooks: under a name of its own, or the one it had. */
function withNamed({ events }: HookPlace, format: SettingsFile['format'], text: string, event: string, matcher: string, hook: Fields, set?: string): string {
  const value = readSettings(format, text);
  const names = isFields(value) ? Object.keys(value) : [];
  const name = set ?? Array.from({ length: names.length + 1 }, (_, index) => `${event}-${index + 1}`).find((one) => !names.includes(one))!;
  const row = (events.some((one) => one.name === event && one.matches) ? { matcher, hooks: [hook] } : hook) as Json;
  const there = valueAt(value, [name, event]);
  if (Array.isArray(there)) return put(format, text, [name, event, there.length], row);
  return names.includes(name) ? put(format, text, [name, event], [row]) : put(format, text, [name], { [event]: [row] });
}

/** Behind the others of its event: into a group with the same pattern and nothing else to say, or into one of its own. */
function withHook(format: SettingsFile['format'], text: string, event: string, matcher: string, hook: Fields): string {
  const groups = groupsIn(format, text, event);
  const same = groups.findIndex((one) => (one.matcher ?? '') === matcher && Array.isArray(one.hooks) && Object.keys(one).every((name) => name === 'matcher' || name === 'hooks'));
  if (same >= 0) return put(format, text, [at, event, same, 'hooks', (groups[same]!.hooks as unknown[]).length], hook as Json);
  const group = { ...(matcher && { matcher }), hooks: [hook] } as Json;
  return groups.length > 0 ? put(format, text, [at, event, groups.length], group) : put(format, text, [at, event], [group]);
}

/** A new hook, a changed one, or none any more. Its file has a copy. */
export function writeHook(desk: Desk, { agent, side, spot, version, hook }: HookWish): void {
  if (!spot) {
    if (!hook) throw new Refusal(400, 'not-understood', 'Which hook?');
    const place = placeOf(desk, agent, side);
    if (!place.events.some(({ name }) => name === hook.event)) no('This agent has no such event for a hook.');
    const [file] = place.files as [SettingsFile];
    const made = { type: 'command', command: reveal({ args: [hook.command] }, null).args![0]!, ...(hook.timeout !== null && { timeout: hook.timeout }) };
    saveSettings(desk, file, openSettings(desk, file), (text) => (place.isNamed ? withNamed(place, file.format, text, hook.event, hook.matcher.trim(), made) : withHook(file.format, text, hook.event, hook.matcher.trim(), made)));
    return;
  }
  const open = openHook(desk, spot, version ?? '');
  const { file: { format }, settings, matcher, hook: old } = open;
  if (!hook) return void saveSettings(desk, open.file, settings, (text) => without(format, text, spot));
  if (old.type !== undefined && old.type !== 'command') no('This hook is no command. Change it in its file.');
  const line = lineFor(old);
  // With arguments of its own the line is only how it is shown.
  const command = hook.command === line ? old.command : reveal({ args: [hook.command] }, { args: [String(old.command ?? '')] }).args![0]!;
  const next = { ...old, command, ...(hook.timeout !== null ? { timeout: hook.timeout } : { timeout: undefined }) } as Fields;
  if (hook.command !== line) delete next.args;
  if (next.timeout === undefined) delete next.timeout;
  saveSettings(desk, open.file, settings, (text) => {
    if (hook.event !== spot.event || hook.matcher.trim() !== matcher) {
      const place = placeOf(desk, spot.agent, spot.side);
      const rest = without(format, text, spot);
      return place.isNamed ? withNamed(place, format, rest, hook.event, hook.matcher.trim(), next, spot.set) : withHook(format, rest, hook.event, hook.matcher.trim(), next);
    }
    const way = wayTo(settings.value, spot);
    return ['command', 'args', 'timeout'].reduce((now, field) => (isDeepStrictEqual(old[field], next[field]) ? now : put(format, now, [...way, field], next[field] as Json | undefined)), text);
  });
}

export function turnHook(desk: Desk, { spot, id, version, on }: { spot: HookSpot | null; id: string | null; version: string; on: boolean }): void {
  const parked = parkedIn(desk);
  const mutedAt = on ? spotOfMuted(id) : null;
  if (mutedAt) {
    const { file, settings } = openHook(desk, mutedAt, version);
    return void saveSettings(desk, file, settings, (text) => put(file.format, text, [mutedAt.set, 'enabled'], undefined));
  }
  if (on) {
    const { one, file, place } = openParked(desk, id, version);
    saveSettings(desk, file, openSettings(desk, file), (text) => (place.isNamed ? withNamed(place, file.format, text, one.event, one.matcher, one.hook, one.set) : withHook(file.format, text, one.event, one.matcher, one.hook)));
    return parked.drop(one.id);
  }
  if (!spot) throw new Refusal(400, 'not-understood', 'Which hook?');
  const { file, settings, matcher, hook } = openHook(desk, spot, version);
  // First here: cut off in between, it stands in both places, and counts as on.
  const off = { id: newId(), agent: spot.agent, side: spot.side, file: file.file, event: spot.event, ...(spot.set !== undefined && { set: spot.set }), matcher, hook };
  parked.add(off);
  try {
    saveSettings(desk, file, settings, (text) => without(file.format, text, spot));
  } catch (error) {
    parked.drop(off.id);
    throw error;
  }
}

function openParked(desk: Desk, id: string | null, version?: string) {
  const one = parkedIn(desk).list().find((off) => off.id === id);
  const place = one && desk.look.parts.find(({ agent, side }) => agent.id === one.agent && side === one.side)?.at.hooks;
  const file = place?.files.find(({ file: its }) => its === one!.file);
  if (!one || !place || !file) throw new Refusal(404, 'not-found', 'There is no such hook any more.');
  if (version !== undefined && versionOf(one.matcher, one.hook) !== version) throw changed();
  return { one, file, place };
}
export function dropHook(desk: Desk, id: string): void {
  const mutedAt = spotOfMuted(id);
  if (mutedAt) {
    const file = placeOf(desk, mutedAt.agent, mutedAt.side).files[mutedAt.place] ?? no('This agent has no hooks.');
    return void saveSettings(desk, file, openSettings(desk, file), (text) => without(file.format, text, mutedAt));
  }
  parkedIn(desk).drop(openParked(desk, id).one.id);
}

const longest = 60_000;
const mostSaid = 8_000;
/** Events at which the code 2 stops what is about to happen. */
const stops = new Set(['PreToolUse', 'UserPromptSubmit', 'Stop', 'SubagentStop', 'PreCompact']);

/** What it answered in JSON, as both agents understand it. */
function wordOf(out: string): HookTried['verdict'] {
  let said: unknown;
  try {
    said = JSON.parse(out);
  } catch {
    return 'passes';
  }
  if (!isFields(said)) return 'passes';
  const more = isFields(said.hookSpecificOutput) ? said.hookSpecificOutput : {};
  // The last is how Antigravity's hooks say it.
  const word = more.permissionDecision ?? (isFields(more.decision) ? more.decision.behavior : undefined) ?? said.decision;
  if (word === 'deny' || said.decision === 'block' || said.continue === false) return 'blocks';
  return word === 'ask' ? 'asks' : word === 'allow' ? 'allows' : 'passes';
}

/** Whose hook it is and on which side it stands, switched off too. */
export const whoseHook = (desk: Desk, { spot, id, version }: { spot: HookSpot | null; id: string | null; version: string }): Pick<HookSpot, 'agent' | 'side'> => spot ?? spotOfMuted(id) ?? openParked(desk, id, version).one;

/** Runs a hook once, as the agent would, with an event the person has written. It does what it does: nothing holds it back. */
export async function tryHook(desk: Desk, { spot, id, version, input }: { spot: HookSpot | null; id: string | null; version: string; input: string }, given: NodeJS.ProcessEnv, gone: AbortSignal): Promise<HookTried> {
  spot ??= spotOfMuted(id);
  const { event, hook, place } = spot
    ?{ event: spot.event, hook: openHook(desk, spot, version).hook, place: placeOf(desk, spot.agent, spot.side) }
    : (({ one }) => ({ event: one.event, hook: one.hook, place: placeOf(desk, one.agent, one.side) }))(openParked(desk, id, version));
  if ((hook.type !== undefined && hook.type !== 'command') || typeof hook.command !== 'string') return no('This hook is no command, so it cannot be tried here.');
  let told: unknown;
  try {
    told = JSON.parse(input);
  } catch {
    throw new Refusal(400, 'not-understood', 'The event is no JSON.');
  }
  const folder = desk.look.project ?? desk.look.world.home;
  const environment = { ...given, ...(place.folderAs && { [place.folderAs]: folder }) } as Record<string, string>;
  const [program, args] = Array.isArray(hook.args) ? [hook.command, hook.args.map(String)] : ['/bin/sh', ['-c', hook.command]];
  const time = Math.min(typeof hook.timeout === 'number' ? hook.timeout * 1000 : longest, longest);
  const began = Date.now();
  const shown = (text: string) => withoutSecrets(text, environment).slice(0, mostSaid);
  try {
    const { code, out, said } = await run(program, args, folder, { input: JSON.stringify(isFields(told) ? { ...told, cwd: folder } : told), env: environment, time, size: 1024 * 1024, ok: Array.from({ length: 256 }, (_, one) => one) });
    if (gone.aborted) throw new Error('nobody waits');
    const words = String(out).trim();
    const verdict = code === 0 ? wordOf(words) : code === 2 && stops.has(event) ? 'blocks' : 'fails';
    return { verdict, code, out: shown(words), said: said === words ? '' : shown(said), took: Date.now() - began };
  } catch (error) {
    if (!(error instanceof RunError)) throw error;
    return { verdict: error.why === 'time' ? 'late' : 'fails', code: error.code, out: '', said: shown(error.said || error.message), took: Date.now() - began };
  }
}
