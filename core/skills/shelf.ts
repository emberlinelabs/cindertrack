import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { newId } from '../../protocol/ids.ts';
import { SkillIdSchema } from '../../protocol/goals.ts';
import { root } from '../programs.ts';
import { version } from '../version.ts';

/** Where the skills lie that come with the app. */
export const ourSkills = path.join(root, 'skills');

export interface Shelf {
  /** Ours, where runners find them although the app itself is being replaced. */
  ours: string;
  /** What the person wrote instead (`words.ts`). No update touches it. */
  own: string;
}

export function shelfOf(home: string): Shelf {
  return { ours: path.join(home, 'skills', version), own: path.join(home, 'skills/own') };
}

/** To be called when the core starts. The folders of earlier versions stay: a chat of yesterday may still read them. */
export function fillShelf({ ours }: Shelf): void {
  for (const id of [...SkillIdSchema.options, 'draw']) {
    const text = readFileSync(path.join(ourSkills, id, 'SKILL.md'), 'utf8');
    const file = path.join(ours, id, 'SKILL.md');
    if (textOf(file) === text) continue;
    mkdirSync(path.dirname(file), { recursive: true });
    // An agent may be reading it right now.
    const fresh = `${file}.${newId()}`;
    writeFileSync(fresh, text);
    renameSync(fresh, file);
  }
}

function textOf(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}
