import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { StartInput } from '../../../protocol/commands.ts';
import { aboutOf } from '../about.ts';
import { readCard, type Card } from '../card.ts';
import { linesAdapter } from '../index.ts';
import type { Times } from '../open.ts';

const root = mkdtempSync(path.join(os.tmpdir(), 'cindertrack-lines-'));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
export const newFolder = () => mkdtempSync(path.join(root, 'f-'));

const folderOf: Record<string, string> = { amp: 'cards', aider: 'cards', continue: 'cards', gemini: 'spare', qwen: 'spare', kimi: 'spare', droid: 'spare' };
export const kinds = Object.keys(folderOf);
export const cardOf = (kind: string): Card =>
  readCard(JSON.parse(readFileSync(path.join(import.meta.dirname, '..', folderOf[kind]!, `${kind}${folderOf[kind] === 'spare' ? '-lines' : ''}.json`), 'utf8')));

/** A program that does what the stand-in of this kind does. */
export function programFor(kind: string, home: string): string {
  const program = path.join(home, 'program');
  writeFileSync(program, `#!/bin/sh\nexec "${process.execPath}" "${path.join(import.meta.dirname, 'stand-in.ts')}" ${kind} "$@"\n`, { mode: 0o755 });
  return program;
}

export function standIn(kind: string, change: Partial<Card> = {}, times: Partial<Times> = {}) {
  const home = newFolder();
  const card = readCard({ ...cardOf(kind), program: [programFor(kind, home)], ...change });
  const environment = { PATH: process.env.PATH ?? '', HOME: home, STAND_IN_HOME: home };
  const adapter = linesAdapter(card, aboutOf(card), { stopMs: 5_000, tailMs: 200, askMs: 100, ...times });
  const permission = adapter.abilities.permissions[0]!;
  const start = (more: Partial<StartInput> = {}): StartInput => ({
    chatId: 'c1', adapter: card.name, folder: newFolder(), options: { model: null, effort: null, permission, fast: false },
    resume: null, skills: [], helpers: true, tools: null, preface: null, moreFolders: [], ...more, environment: { ...environment, ...more.environment },
  });
  return {
    card, adapter, start, home, environment,
    /** How the program was called, the first time first. */
    noted(): { words: string[]; whole: string; environment: Record<string, string>; folder: string }[] {
      const file = path.join(home, 'noted.jsonl');
      return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];
    },
  };
}
