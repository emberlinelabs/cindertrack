import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Permission } from '../../protocol/commands.ts';
import { isGuarded, realPlace } from '../guarded.ts';

/** Pi asks nobody before it acts. What goes without a question is decided here. */

export interface Where {
  folder: string;
  moreFolders: readonly string[];
  /** The folders of the skills it was given: it was told to read them. */
  skills: readonly string[];
  home: string;
  /** The chat has goal tools, which the agent calls in its shell. */
  goalTools: boolean;
}

/** These only find or bundle other calls; each of those is asked about by itself. */
const bundles = new Set(['codemode', 'tool_search']);
const readers = new Set(['read', 'ls', 'grep', 'find']);
const writers = new Set(['write', 'edit']);

/** `cindertrack goal` with plain or quoted words behind it: no chain, pipe, redirect or substitution can stand there. */
const goalCommand = /^cindertrack goal(?:[ \t]+(?:[\p{L}\p{N}_@%+=:,./-]|'[^']*'|"[^"$`\\!]*")+)*\s*$/u;

export const isGoalCommand = (command: unknown): boolean => typeof command === 'string' && goalCommand.test(command);

export function mayGo(permission: Permission, tool: string, input: unknown, where: Where): boolean {
  if (permission === 'free' || permission === 'fenced' || bundles.has(tool)) return true;
  const given = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  if (readers.has(tool)) {
    // The pattern of `find` may climb out of the folder it begins in.
    if (tool === 'find' && /(^|[\\/])\.\.([\\/]|$)|^[\\/~]/.test(String(given.pattern ?? ''))) return false;
    return insideOf(tool === 'read' ? given.path : (given.path ?? '.'), where, where.skills) !== null;
  }
  if (writers.has(tool)) {
    const inside = permission === 'edits' ? insideOf(given.path, where) : null;
    return inside !== null && !isGuarded(inside);
  }
  return tool === 'bash' && where.goalTools && isGoalCommand(given.command);
}

/** The path as Pi will read it, or null when that is not certain. */
export function placeOf(given: unknown, folder: string, home: string): string | null {
  if (typeof given !== 'string') return null;
  const written = given.startsWith('@') ? given.slice(1) : given;
  if (!written) return null;
  if (written === '~' || written.startsWith('~/')) return path.join(home, written.slice(1));
  if (written.startsWith('~')) return null;
  if (written.startsWith('file:')) {
    try {
      return fileURLToPath(written);
    } catch {
      return null;
    }
  }
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(written) ? null : path.resolve(folder, written);
}

/** The rest of the path below the project, or one of `also`, links followed; null: outside. */
export function insideOf(given: unknown, where: Pick<Where, 'folder' | 'moreFolders' | 'home'>, also: readonly string[] = []): string | null {
  const place = placeOf(given, where.folder, where.home);
  const real = place && realPlace(place);
  if (!real) return null;
  for (const root of [where.folder, ...where.moreFolders, ...also]) {
    const realRoot = realPlace(root);
    const below = realRoot && path.relative(realRoot, real);
    if (below !== null && below !== '..' && !below.startsWith(`..${path.sep}`) && !path.isAbsolute(below)) return below;
  }
  return null;
}
