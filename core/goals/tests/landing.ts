import path from 'node:path';
import type { Landing } from '../../../protocol/goals.ts';
import { newProject, sh, temporary } from '../../git/tests/repositories.ts';
import { makeWorktree } from '../../git/worktree.ts';
import type { LandingGoal, LandingTools, Note } from '../land.ts';

export const mergePush: Landing = { how: 'merge-push', into: null, after: null };

/** Tools that keep what they were asked. */
export function newTools(more: Partial<LandingTools> = {}) {
  const notes: Note[] = [];
  const tested: string[] = [];
  const ran: string[] = [];
  const tools: LandingTools = {
    // As a store would keep it.
    note: async (note) => void notes.push(JSON.parse(JSON.stringify(note))),
    test: async (folder) => (tested.push(folder), { ok: true, said: '' }),
    run: async (command, folder) => (ran.push(`${command} in ${folder}`), { ok: true, said: 'built' }),
    ...more,
  };
  return { ...tools, tools, notes, tested, ran };
}

export async function newGoal(folder: string, title = 'Fix a bug', more: Partial<LandingGoal> = {}): Promise<LandingGoal> {
  const made = await makeWorktree({ project: folder, home: path.join(temporary, 'home'), title, base: null });
  return { id: made.branch, title, folder: made.folder, branch: made.branch, base: made.base, from: made.from, files: [], ...more };
}

export async function newProjectWithGoal(files?: Record<string, string>) {
  const { folder, server } = newProject(files);
  return { folder, server, goal: await newGoal(folder) };
}

/** A goal that worked in the person's own checkout. */
export const inPlace = (folder: string, files: string[]): LandingGoal => ({ id: `in ${folder}`, title: 'Fix a bug', folder, branch: null, base: sh(folder, 'rev-parse', 'HEAD'), from: 'main', files });

export const status = (folder: string): string => sh(folder, 'status', '--porcelain', '-uall');
export const at = (folder: string, name: string): string => sh(folder, 'rev-parse', name);
