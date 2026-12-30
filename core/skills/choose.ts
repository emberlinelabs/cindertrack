import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { SkillIdSchema, type SkillId, type Way } from '../../protocol/goals.ts';
import type { Shelf } from './shelf.ts';

export interface ChosenSkill {
  /** The name of its folder, by which the agent knows it. */
  id: string;
  folder: string;
  from: 'ours' | 'own' | 'repository';
}

/** By what names repositories call a skill for the same purpose, the likeliest first. */
const alsoCalled: Record<SkillId, string[]> = {
  lean: ['lean'],
  'try-it': ['try-it', 'verify', 'qa'],
  'read-again': ['read-again', 'review', 'code-review'],
  land: ['land', 'ship', 'merge'],
  explain: ['explain'],
};
const inRepository = ['.claude/skills', '.agents/skills'];

/** Lies beside the person's own copy of a skill once they went back to ours. */
export const notUsed = 'not-used';

const isSkill = (folder: string) => statSync(path.join(folder, 'SKILL.md'), { throwIfNoEntry: false })?.isFile() ?? false;

/** The person's own copy of a skill of ours, or ours. */
export function inApp(shelf: Shelf, id: string): ChosenSkill {
  const own = path.join(shelf.own, id);
  return isSkill(own) && !existsSync(path.join(own, notUsed)) ? { id, folder: own, from: 'own' } : { id, folder: path.join(shelf.ours, id), from: 'ours' };
}

/** The skills a chat begins with, and where from: the repository knows its own ways best, then the person, then we. */
export function skillsFor({ skills, surfaces }: Pick<Way, 'skills'> & Partial<Pick<Way, 'surfaces'>>, project: { path: string }, shelf: Shelf): ChosenSkill[] {
  const chosen = SkillIdSchema.options
    .filter((id) => skills[id])
    .map((id): ChosenSkill => {
      const theirs = alsoCalled[id].flatMap((name) => inRepository.map((place) => path.join(project.path, place, name))).find(isSkill);
      return theirs ? { id: path.basename(theirs), folder: theirs, from: 'repository' } : inApp(shelf, id);
    });
  // It tells how our own tools are used, so no skill of a repository can stand for it.
  return surfaces ? [...chosen, inApp(shelf, 'draw')] : chosen;
}

/** Skills as words, for an agent that loads none itself. One of the repository may be long and point to files beside it, and few chats draw: these the agent reads when it needs them. */
export function asPreface(skills: ChosenSkill[]): string | null {
  if (skills.length === 0) return null;
  const parts = skills.map(({ id, folder, from }) => {
    const { description, body } = readSkill(folder);
    return `<skill name="${id}">\n${description}${from === 'repository' || id === 'draw' ? ` Read ${path.join(folder, 'SKILL.md')} before such work.` : `\n\n${body}`}\n</skill>`;
  });
  // An agent looks for a skill it reads of among its own, fails, and says so at the head of its turn.
  return `Skills for some kinds of work. Follow the one whose first line fits what you are doing. What stands here is the skill itself: it is not installed, so do not try to load it by its name, also when somebody asks for it by that.\n\n${parts.join('\n\n')}`;
}

export function readSkill(folder: string): { name: string; description: string; body: string } {
  const { field, body } = frontOf(readFileSync(path.join(folder, 'SKILL.md'), 'utf8').replaceAll('\r\n', '\n'));
  return { name: field('name') || path.basename(folder), description: field('description') ?? '', body };
}

/** The fields between the two `---` at the top of a text, all of that as it stands there (`head`), and the words behind it. */
export function frontOf(text: string): { field(name: string): string | undefined; names: string[]; head: string; body: string } {
  const [head = '', fields = ''] = text.match(/^---\n([^]*?\n)---(?:\n|$)/) ?? [];
  // Only what is needed of YAML: a value on its line, in quotes, or folded over the lines below.
  const field = (name: string) =>
    fields
      .match(new RegExp(`^${name}:(?:[ \\t]*[>|][+-]?(?=\\n))?(.*(?:\\n[ \\t]+.*)*)`, 'm'))?.[1]!
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^(['"])(.*)\1$/, '$2');
  return { field, names: [...fields.matchAll(/^([\w-]+):/gm)].map((match) => match[1]!), head, body: text.slice(head.length).trim() };
}
