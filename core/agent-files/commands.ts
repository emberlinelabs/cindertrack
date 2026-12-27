import { createHash } from 'node:crypto';
import path from 'node:path';
import type { SettingsFile } from '../../adapters/places.ts';
import { mostCommands, QuickCommandSchema, QuickPromptSchema, type QuickCommand, type QuickCommandLine, type QuickPrompt, type QuickPromptLine } from '../../protocol/agent-files.ts';
import { Refusal } from '../refusal.ts';
import { openSettings, saveSettings, type Desk } from './desk.ts';
import { changed } from './disk.ts';
import { commandsOf } from './places.ts';
import { change, put, valueAt } from './settings-text.ts';

/** The quick commands of a project and its words for the chat, in a file that goes into Git with it, and those of the person, with our own data. */

const versionOf = (row: unknown) => createHash('sha256').update(JSON.stringify(row)).digest('hex').slice(0, 32);

type List = 'commands' | 'prompts';

function open(desk: Desk) {
  const file: SettingsFile = { file: commandsOf(desk.look), format: 'json' };
  const settings = openSettings(desk, file);
  const rowsOf = (list: List): unknown[] => {
    const rows = valueAt(settings.value, [list]);
    return Array.isArray(rows) ? rows : [];
  };
  return { file, settings, rowsOf };
}

/** A row that cannot be understood is left out here and left alone in the file. */
export const listCommands = (desk: Desk): QuickCommandLine[] =>
  open(desk).rowsOf('commands').flatMap((row) => {
    const read = QuickCommandSchema.safeParse(row);
    return read.success ? [{ ...read.data, version: versionOf(row) }] : [];
  });
export const listPrompts = (desk: Desk): QuickPromptLine[] =>
  open(desk).rowsOf('prompts').flatMap((row) => {
    const read = QuickPromptSchema.safeParse(row);
    return read.success ? [{ ...read.data, version: versionOf(row) }] : [];
  });

type Was = { name: string; version: string } | null;
export const writeCommand = (desk: Desk, was: Was, command: QuickCommand | null): void => write(desk, 'commands', ['name', 'command', 'shortcut'], was, command);
export const writePrompt = (desk: Desk, was: Was, prompt: QuickPrompt | null): void => write(desk, 'prompts', ['name', 'prompt', 'send', 'shortcut'], was, prompt);

/** `was`: the one that is changed or, with `next` null, taken away. Null: a new one. */
function write(desk: Desk, list: List, fields: string[], was: Was, next: QuickCommand | QuickPrompt | null): void {
  const { file, settings, rowsOf } = open(desk);
  const rows = rowsOf(list);
  const names = rows.map((row) => valueAt(row, ['name']));
  const index = was ? names.indexOf(was.name) : rows.length;
  if (was && (index < 0 || versionOf(rows[index]) !== was.version)) throw changed();
  if (!was && rows.length >= mostCommands) throw new Refusal(409, 'too-many', `A list holds up to ${mostCommands} commands.`);
  if (next && names.some((name, at) => at !== index && name === next.name)) throw new Refusal(409, 'exists', `There is a command "${next.name}" already.`);
  const others = (['commands', 'prompts'] as const).flatMap((one) => rowsOf(one).filter((_, at) => one !== list || at !== index));
  if (next?.shortcut && others.some((row) => valueAt(row, ['shortcut']) === next.shortcut)) throw new Refusal(409, 'exists', `${next.shortcut} belongs to another command.`);
  saveSettings(desk, file, settings, (before) => {
    // Without a list of commands a version that knows of no prompts takes the whole file for a wrong one.
    const text = next && valueAt(settings.value, ['commands']) === undefined ? put('json', before, ['commands'], []) : before;
    if (!next || !was) return put('json', text, [list, index], next ? { ...next } : undefined);
    return fields.reduce((now, field) => {
      const value = (next as Record<string, string | true | undefined>)[field];
      return value === undefined ? put('json', now, [list, index, field], undefined) : change('json', now, [list, index, field], value);
    }, text);
  });
}
