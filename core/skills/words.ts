import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { SkillId } from '../../protocol/goals.ts';
import type { SkillWords, SkillWordsWish } from '../../protocol/services.ts';
import { changed, versionOf } from '../agent-files/disk.ts';
import { writePrivateText } from '../private-file.ts';
import { frontOf, inApp, notUsed } from './choose.ts';
import type { Shelf } from './shelf.ts';

/** What an agent is told to do by a skill of ours, or by the person's own copy of it. */
export function readWords(shelf: Shelf, id: SkillId): SkillWords {
  const { text, from } = fileOf(shelf, id);
  return { text: frontOf(text).body, version: versionOf(text), edited: from === 'own' };
}

/** `version`: of the words the person had before them. `text` null: the original again. */
export function writeWords(shelf: Shelf, id: SkillId, { version, text }: Pick<SkillWordsWish, 'version' | 'text'>): SkillWords {
  const now = fileOf(shelf, id);
  if (versionOf(now.text) !== version) throw changed();
  const folder = path.join(shelf.own, id);
  const next = text?.replaceAll('\r\n', '\n').trim() ?? null;
  // Ours, written out as the person's own, would be cut off from every update.
  if (next !== null && next !== frontOf(textIn(path.join(shelf.ours, id))).body) {
    mkdirSync(folder, { recursive: true });
    // The head stays: an agent finds the skill by it, and one that has it before all else in its prompt would lose its cache.
    writePrivateText(path.join(folder, 'SKILL.md'), `${frontOf(now.text).head}\n${next}\n`);
    rmSync(path.join(folder, notUsed), { force: true });
  } else if (now.from === 'own') {
    // Not deleted: a chat that began with it reads it there.
    writeFileSync(path.join(folder, notUsed), '');
  }
  return readWords(shelf, id);
}

function fileOf(shelf: Shelf, id: SkillId) {
  const { folder, from } = inApp(shelf, id);
  return { text: textIn(folder), from };
}
const textIn = (folder: string) => readFileSync(path.join(folder, 'SKILL.md'), 'utf8').replaceAll('\r\n', '\n');
