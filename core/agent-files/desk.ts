import { isDeepStrictEqual } from 'node:util';
import type { SettingsFile, Switch, Switches, Thing } from '../../adapters/places.ts';
import { Refusal } from '../refusal.ts';
import type { Copies } from './copies.ts';
import { hold, write, type Held } from './disk.ts';
import { spotOf, type Look, type Spot } from './places.ts';
import { BrokenText, put, readSettings, valueAt } from './settings-text.ts';

/** What the parts of this folder work with: whose files one looks at, and where copies go. */
export interface Desk {
  look: Look;
  copies: Copies;
}

/** What a file of ours may be read by: one of the person may hold secrets, one of a project goes into Git. */
export const rightsFor = ({ side }: Pick<Spot, 'side'>) => (side === 'person' ? 0o600 : 0o644);

export interface Settings {
  spot: Spot;
  held: Held;
  value: unknown;
}
const brokenIn = (file: string, error: unknown): unknown =>
  error instanceof BrokenText ? new Refusal(409, 'broken-file', `${file}, line ${error.line}, cannot be read. Nothing was written.`, { file, line: error.line }) : error;

export function openSettings({ look }: Desk, { file, format }: SettingsFile): Settings {
  const spot = spotOf(look, file, ['settings']);
  const held = hold(spot.real);
  try {
    return { spot, held, value: readSettings(format, held.text) };
  } catch (error) {
    throw brokenIn(file, error);
  }
}

/** Nothing is written when the new text would not be read again. */
export function saveSettings({ copies }: Desk, { file, format }: SettingsFile, { spot, held }: Settings, edit: (text: string) => string): string {
  try {
    const next = edit(held.text);
    readSettings(format, next);
    return write(copies, spot.real, held, next, rightsFor(spot));
  } catch (error) {
    throw brokenIn(file, error);
  }
}

/** Whether a thing is on; what nobody speaks of is. A settings file that cannot be read says nothing. */
export function isOn(desk: Desk, { read }: Switches, thing: Thing, instead?: { file: string; value: unknown }): boolean {
  for (const one of read) {
    let value = instead?.file === one.file ? instead.value : undefined;
    if (value === undefined) {
      try {
        value = openSettings(desk, one).value;
      } catch {
        continue;
      }
    }
    const says = opinion(one, value, thing);
    if (says !== null) return says;
  }
  return true;
}

function opinion(one: Switch, value: unknown, thing: Thing): boolean | null {
  const said = valueAt(value, one.kind === 'key' ? [...one.at, thing.name] : one.at);
  if (one.kind === 'key') return said === undefined ? null : !isDeepStrictEqual(said, one.off);
  const rows = Array.isArray(said) ? said : [];
  return rows.map((row) => one.says(row, thing)).findLast((says) => says !== null) ?? null;
}

export function turn(desk: Desk, switches: Switches, thing: Thing, on: boolean): void {
  const { write: one } = switches;
  if (isOn(desk, switches, thing) === on) return;
  const settings = openSettings(desk, one);
  const isDone = (text: string) => isOn(desk, switches, thing, { file: one.file, value: readSettings(one.format, text) }) === on;
  saveSettings(desk, one, settings, (text) => {
    const way = [...one.at, thing.name];
    // First what says the opposite goes. Only if that is not enough, the wish is written down.
    let next = one.kind === 'key' ? put(one.format, text, way, undefined) : withoutRows(one, text, thing, !on);
    if (isDone(next)) return next;
    if (one.kind === 'key') next = put(one.format, text, way, on ? one.on : one.off);
    else {
      const row = one.row(thing, on);
      const rows = valueAt(readSettings(one.format, next), one.at);
      if (row !== null) next = put(one.format, next, [...one.at, Array.isArray(rows) ? rows.length : 0], row);
    }
    if (isDone(next)) return next;
    throw new Refusal(409, 'cannot', on ? `Another setting of the agent keeps "${thing.name}" off. It has to be changed there.` : `Another setting of the agent keeps "${thing.name}" on. It has to be changed there.`);
  });
}

function withoutRows(one: Extract<Switch, { kind: 'rows' }>, text: string, thing: Thing, on: boolean): string {
  const row = one.row(thing, on);
  const rows = valueAt(readSettings(one.format, text), one.at);
  if (row === null || !Array.isArray(rows)) return text;
  return rows.reduceRight<string>((next, given, index) => (isDeepStrictEqual(given, row) ? put(one.format, next, [...one.at, index], undefined) : next), text);
}
