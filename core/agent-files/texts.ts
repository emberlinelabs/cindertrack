import { existsSync, lstatSync, mkdirSync, readdirSync, readlinkSync, statSync } from 'node:fs';
import path from 'node:path';
import type { SideName, Text, TextLine } from '../../protocol/agent-files.ts';
import { Refusal } from '../refusal.ts';
import { rightsFor, type Desk } from './desk.ts';
import { changed, hold, write } from './disk.ts';
import { entryOf, partOf, realOf, spotOf, type Spot } from './places.ts';

/** The files the person writes to the agents in words: read, written, made, copied and taken away by their path. */

/** shortcut: four letters a token, right to about a fifth for English and JSON; each model counts for itself. */
export const tokensOf = (text: string): number => Math.round(text.length / 4);

const kinds = ['instructions', 'skill', 'helper'] as const;

/** Every instruction file that is there, and for each agent without one the place for it. */
export function listInstructions({ look }: Desk): TextLine[] {
  const lines = new Map<string, TextLine>();
  const add = (file: string, side: SideName, agent: string | null) => {
    const line = lines.get(file) ?? lineOf(file, side);
    if (agent && !line.agents.includes(agent)) line.agents.push(agent);
    lines.set(file, line);
  };
  for (const { agent, side, at } of look.parts) {
    for (const group of at.instructions) {
      const there = group.filter((file) => existsSync(file));
      // An empty file does not count for those that read only one.
      const read = group.length === 1 ? there[0] : there.find((file) => statSync(file).size > 0);
      for (const file of there) add(file, side, file === read ? agent.id : null);
      if (!read && at.newInstructions && group.includes(at.newInstructions)) add(at.newInstructions, side, agent.id);
    }
    for (const { folder, ending } of at.notes ?? []) {
      for (const name of namesIn(folder)) if (name.endsWith(ending)) add(path.join(folder, name), side, agent.id);
    }
  }
  return [...lines.values()].sort((a, b) => a.side.localeCompare(b.side) || a.path.localeCompare(b.path));

  function lineOf(file: string, side: SideName): TextLine {
    const base = { path: file, side, agents: [], link: linkOf(file), there: existsSync(file) };
    try {
      const { version, text } = hold(spotOf(look, file, kinds).real);
      return { ...base, version, bytes: Buffer.byteLength(text) };
    } catch {
      return { ...base, version: null, bytes: 0 };
    }
  }
}

export const linkOf = (one: string) => (lstatSync(one, { throwIfNoEntry: false })?.isSymbolicLink() ? path.resolve(path.dirname(one), readlinkSync(one)) : null);
/** What lies open in a folder; none if it is not there or cannot be read. */
export function namesIn(folder: string): string[] {
  try {
    return readdirSync(folder).filter((name) => !name.startsWith('.')).sort();
  } catch {
    return [];
  }
}

export function readText({ look }: Desk, file: string): Text {
  const spot = spotOf(look, file, kinds);
  const { text, version } = hold(spot.real);
  if (version === null) throw noFile();
  return { path: file, side: spot.side, agents: spot.agents, link: linkOf(file), text, version };
}
export const noFile = () => new Refusal(404, 'not-found', 'There is no such file.');

/** `version`: the one that was read, null for a new file. */
export function writeText({ look, copies }: Desk, file: string, version: string | null, text: string): { version: string } {
  const spot = spotOf(look, file, kinds);
  // A file right in the folder of skills would be none.
  if (spot.kind === 'skill' && !skillOf(look, spot)) throw new Refusal(403, 'outside', 'This is no place for a file of a skill.');
  const held = hold(spot.real);
  if (held.version !== version) throw version === null ? exists(file) : changed();
  return { version: write(copies, spot.real, held, text, rightsFor(spot)) };
}
export const exists = (file: string) => new Refusal(409, 'exists', `${file} is there already.`);

/** The folder of the skill a path lies in; null for one that is no more than such a folder itself. */
export function skillOf(look: Desk['look'], { path: file }: Pick<Spot, 'path'>): string | null {
  const top = look.parts.flatMap(({ at }) => at.skills).find((folder) => file.startsWith(folder + path.sep));
  const [name, ...rest] = top ? path.relative(top, file).split(path.sep) : [];
  return top && rest.length > 0 ? path.join(top, name!) : null;
}

/** A file, a whole skill, or only the link to one. The answer names the copy that was made. */
export function removeText({ look, copies }: Desk, file: string, version: string | null): { copy: string } {
  const spot = entryOf(look, file, kinds);
  const stat = lstatSync(spot.real, { throwIfNoEntry: false });
  if (!stat) throw noFile();
  const told = stat.isDirectory() ? path.join(spot.real, 'SKILL.md') : spot.real;
  if (!stat.isSymbolicLink() && (existsSync(told) ? hold(told).version : null) !== version) throw changed();
  return { copy: copies.remove(spot.real).id };
}

/** Writes the same words where another agent reads them. */
export function copyInstructions(desk: Desk, file: string, to: { agent: string; side: SideName }): { path: string; version: string } {
  const { at } = partOf(desk.look, to.agent, to.side);
  const { text } = readText(desk, file);
  if (spotOf(desk.look, file, ['instructions']) && at.instructions.flat().some((one) => existsSync(one) && realOf(one) === realOf(file))) throw seesIt();
  if (!at.newInstructions) throw new Refusal(409, 'cannot', 'This agent reads no such file.');
  mkdirSync(path.dirname(at.newInstructions), { recursive: true });
  return { path: at.newInstructions, ...writeText(desk, at.newInstructions, null, text) };
}
export const seesIt = () => new Refusal(409, 'sees-it', 'This agent reads it already.');
