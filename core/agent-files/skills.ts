import { constants, cpSync, existsSync, lstatSync, mkdirSync, readlinkSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Thing } from '../../adapters/places.ts';
import { newId } from '../../protocol/ids.ts';
import type { SideName, SkillLine } from '../../protocol/agent-files.ts';
import { Refusal } from '../refusal.ts';
import { isOn, turn, type Desk } from './desk.ts';
import { hold } from './disk.ts';
import { frontOf, writeFront } from './front.ts';
import { isInside, partOf, realOf, spotOf } from './places.ts';
import { exists, linkOf, namesIn, noFile, seesIt, skillOf, tokensOf, writeText } from './texts.ts';

/** Skills of all agents. Several agents read the same folder, and one folder links to another: what is one skill stands here once. */

export function listSkills(desk: Desk): SkillLine[] {
  const { look } = desk;
  const lines = new Map<string, SkillLine>();
  for (const { agent, side, at } of look.parts) {
    for (const folder of at.skills) {
      for (const name of namesIn(folder)) {
        const place = path.join(folder, name);
        const real = realOf(place);
        if (!statSync(path.join(place, 'SKILL.md'), { throwIfNoEntry: false })?.isFile()) continue;
        const line = lines.get(real) ?? { ...read(desk, place), at: [], agents: [] };
        lines.set(real, line);
        if (!line.at.some((one) => one.path === place)) line.at.push({ path: place, side, link: linkOf(place) });
        if (line.agents.some((one) => one.id === agent.id && one.side === side)) continue;
        line.agents.push({ id: agent.id, side, on: !at.skillSwitches || isOn(desk, at.skillSwitches, { name: line.name, path: real }), canSwitch: Boolean(at.skillSwitches) && line.version !== null });
      }
    }
  }
  for (const line of lines.values()) line.at.sort((a, b) => Number(a.link !== null) - Number(b.link !== null));
  return [...lines.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function read({ look }: Desk, folder: string): Pick<SkillLine, 'name' | 'about' | 'version' | 'files' | 'tokens'> {
  try {
    const { text, version } = hold(spotOf(look, path.join(folder, 'SKILL.md'), ['skill']).real);
    const { field } = frontOf(text);
    const [name, about] = [field('name') || path.basename(folder), field('description') ?? ''];
    return { name, about, version, files: filesIn(folder), tokens: { listed: tokensOf(`${name}: ${about}`), whole: tokensOf(text) } };
  } catch {
    return { name: path.basename(folder), about: '', version: null, files: [], tokens: { listed: 0, whole: 0 } };
  }
}

function filesIn(folder: string, most = 200): string[] {
  const files: string[] = [];
  const open = [''];
  for (let inside = open.shift(); inside !== undefined && files.length < most; inside = open.shift()) {
    for (const name of namesIn(path.join(folder, inside))) {
      const one = path.join(inside, name);
      const stat = lstatSync(path.join(folder, one));
      if (stat.isDirectory() && name !== 'node_modules') open.push(one);
      else if (stat.isFile() && one !== 'SKILL.md') files.push(one);
    }
  }
  return files.slice(0, most);
}

export const shortName = /^[a-z0-9][a-z0-9-]{0,63}$/;
export function newName(name: string): string {
  if (!shortName.test(name)) throw new Refusal(400, 'bad-name', 'A name has small letters, digits and "-", 64 at most.');
  return name;
}

export function makeSkill(desk: Desk, to: { agent: string; side: SideName }, { name, about, words }: { name: string; about: string; words: string }): { path: string; version: string } {
  const folder = path.join(partOf(desk.look, to.agent, to.side).at.skills[0]!, newName(name));
  if (lstatSync(folder, { throwIfNoEntry: false })) throw exists(folder);
  return { path: folder, ...writeText(desk, path.join(folder, 'SKILL.md'), null, writeFront({ name, description: about }, words)) };
}

function thingOf({ look }: Desk, folder: string): Thing {
  const { real, path: place } = spotOf(look, path.join(folder, 'SKILL.md'), ['skill']);
  if (!skillOf(look, { path: place }) || !existsSync(real)) throw noFile();
  return { name: frontOf(hold(real).text).field('name') || path.basename(folder), path: path.dirname(real) };
}

/** Also through a link. */
const areIn = (folders: string[], real: string) => folders.some((one) => namesIn(one).some((name) => realOf(path.join(one, name)) === real));

export function turnSkill(desk: Desk, folder: string, agent: string, side: SideName, on: boolean): void {
  const { skillSwitches, skills } = partOf(desk.look, agent, side).at;
  const thing = thingOf(desk, folder);
  if (!areIn(skills, thing.path)) throw new Refusal(409, 'cannot', 'This agent does not read this skill.');
  if (!skillSwitches) throw new Refusal(409, 'cannot', 'This agent has no switch for a single skill.');
  turn(desk, skillSwitches, thing, on);
}

/** The whole folder. Links that lead out of it stay behind and are named. */
export function copySkill(desk: Desk, folder: string, to: { agent: string; side: SideName }): { path: string; left: string[] } {
  const { path: real } = thingOf(desk, folder);
  const { skills } = partOf(desk.look, to.agent, to.side).at;
  if (areIn(skills, real)) throw seesIt();
  const place = path.join(skills[0]!, path.basename(folder));
  const target = spotOf(desk.look, place, ['skill']).real;
  if (lstatSync(place, { throwIfNoEntry: false })) throw exists(place);

  const left: string[] = [];
  const fresh = path.join(path.dirname(target), `.${path.basename(target)}.${newId()}`);
  mkdirSync(path.dirname(target), { recursive: true });
  try {
    cpSync(real, fresh, {
      recursive: true,
      verbatimSymlinks: true,
      mode: constants.COPYFILE_FICLONE,
      filter(one) {
        if (path.basename(one) === '.git') return false;
        if (!lstatSync(one).isSymbolicLink()) return true;
        const leads = readlinkSync(one);
        const stays = !path.isAbsolute(leads) && isInside(path.resolve(path.dirname(one), leads), real);
        if (!stays) left.push(path.relative(real, one));
        return stays;
      },
    });
    renameSync(fresh, target);
  } catch (error) {
    rmSync(fresh, { recursive: true, force: true });
    throw error;
  }
  return { path: place, left };
}
