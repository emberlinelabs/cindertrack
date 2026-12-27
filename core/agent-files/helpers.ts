import { existsSync } from 'node:fs';
import path from 'node:path';
import type { HelperPlace } from '../../adapters/places.ts';
import { isFields } from '../../adapters/server-forms.ts';
import type { HelperLine, SideName } from '../../protocol/agent-files.ts';
import { Refusal } from '../refusal.ts';
import { isOn, rightsFor, turn, type Desk } from './desk.ts';
import { hold, write } from './disk.ts';
import { frontOf, putFront, writeFront } from './front.ts';
import { partOf, spotOf, type Look } from './places.ts';
import { put, readSettings } from './settings-text.ts';
import { newName } from './skills.ts';
import { exists, linkOf, namesIn, noFile, writeText } from './texts.ts';

/** The helpers a person has described for an agent: a file for each, in Markdown or, for Codex, in TOML. */

interface Told {
  name: string;
  about: string;
  words: string;
  /** What else is said in it. */
  more: string[];
  model: string | null;
  isOff: boolean;
}

/** All that is said of the helpers in a folder, but for those that are off or cannot be read. */
export function readHelper(look: Look, place: HelperPlace): Pick<Told, 'name' | 'about' | 'words' | 'model'>[] {
  return namesIn(place.folder).filter((file) => file.endsWith(`.${place.format}`)).flatMap((file) => {
    const whole = path.join(place.folder, file);
    try {
      const { name, about, words, model, isOff } = tell(place, whole, hold(spotOf(look, whole, ['helper']).real).text);
      return isOff ? [] : [{ name, about, words, model }];
    } catch {
      return [];
    }
  });
}

export function listHelpers(desk: Desk): HelperLine[] {
  return desk.look.parts.flatMap(({ agent, side, at }) => {
    const { helpers: place } = at;
    if (!place) return [];
    return namesIn(place.folder)
      .filter((file) => file.endsWith(`.${place.format}`))
      .map((file): HelperLine => {
        const whole = path.join(place.folder, file);
        const line = { path: whole, agent: agent.id, side, link: linkOf(whole), canSwitch: Boolean(place.switches ?? place.offField) };
        try {
          const { text, version } = hold(spotOf(desk.look, whole, ['helper']).real);
          const { name, about, isOff } = tell(place, whole, text);
          return { ...line, name, about, version, on: !isOff && (!place.switches || isOn(desk, place.switches, { name, path: whole })) };
        } catch {
          return { ...line, name: path.basename(file, `.${place.format}`), about: '', version: null, on: true, canSwitch: false };
        }
      });
  });
}

function tell({ format, offField }: HelperPlace, file: string, text: string): Told {
  const called = path.basename(file, `.${format}`);
  const word = (value: unknown) => (typeof value === 'string' ? value : '');
  if (format === 'toml') {
    const fields = readSettings('toml', text);
    const { name, description, developer_instructions: words, ...more } = isFields(fields) ? fields : {};
    return { name: word(name) || called, about: word(description), words: word(words), more: Object.keys(more), model: word(more.model) || null, isOff: false };
  }
  const { field, names, body } = frontOf(text);
  const isOff = offField !== undefined && field(offField) === 'true';
  // "inherit" is that of whoever calls it, and here nobody does.
  const model = field('model')?.replace(/\s+#.*$/, '');
  return { name: field('name') || called, about: field('description') ?? '', words: body, more: names.filter((name) => !['name', 'description', offField].includes(name)), model: model && model !== 'inherit' ? model : null, isOff };
}

function placeOf({ look }: Desk, agent: string, side: SideName): HelperPlace {
  const { helpers } = partOf(look, agent, side).at;
  if (!helpers) throw new Refusal(409, 'cannot', 'This agent has no files for subagents.');
  return helpers;
}

export function makeHelper(desk: Desk, to: { agent: string; side: SideName }, { name, about, words }: { name: string; about: string; words: string }): { path: string; version: string } {
  const { folder, format, always } = placeOf(desk, to.agent, to.side);
  const file = path.join(folder, `${newName(name)}.${format}`);
  if (existsSync(file)) throw exists(file);
  const text =
    format === 'md'
      ? writeFront({ name, description: about, ...always }, words)
      : Object.entries({ name, description: about, developer_instructions: `${words.trim()}\n` }).reduce((whole, [field, value]) => put('toml', whole, [field], value), '');
  return { path: file, ...writeText(desk, file, null, text) };
}

function owned(desk: Desk, file: string) {
  const { real, side, path: whole } = spotOf(desk.look, file, ['helper']);
  const part = desk.look.parts.find((one) => one.side === side && one.at.helpers?.folder === path.dirname(whole));
  const held = hold(real);
  if (!part || held.version === null) throw noFile();
  return { real, side, agent: part.agent.id, place: part.at.helpers!, held };
}

export function turnHelper(desk: Desk, file: string, on: boolean): void {
  const { real, side, place, held } = owned(desk, file);
  if (place.switches) return turn(desk, place.switches, { name: tell(place, file, held.text).name, path: file }, on);
  if (!place.offField) throw new Refusal(409, 'cannot', 'This agent has no switch for a single subagent.');
  write(desk.copies, real, held, putFront(held.text, place.offField, on ? null : 'true'), rightsFor({ side }));
}

/** For another agent only the name, the purpose and the words are carried over: models and tools have other names there. `left` says what stayed behind. */
export function copyHelper(desk: Desk, file: string, to: { agent: string; side: SideName }): { path: string; version: string; left: string[] } {
  const { agent, side, place, held } = owned(desk, file);
  if (agent === to.agent) {
    if (side === to.side) throw exists(file);
    const target = path.join(placeOf(desk, to.agent, to.side).folder, path.basename(file));
    return { path: target, ...writeText(desk, target, null, held.text), left: [] };
  }
  const { name, about, words, more } = tell(place, file, held.text);
  const short = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return { ...makeHelper(desk, to, { name: short, about, words }), left: more };
}
