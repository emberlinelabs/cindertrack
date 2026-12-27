import path from 'node:path';
import type { CopyDiffers } from '../../protocol/agent-files.ts';
import { isFields } from '../../adapters/server-forms.ts';
import type { Note } from './copies.ts';
import type { Desk } from './desk.ts';
import { hold } from './disk.ts';
import { isSettings } from './places.ts';
import { readSettings } from './settings-text.ts';

/** What bringing a copy back would do to what stands there now. Settings may hold secrets, so of them only names go out, never a value. */

const most = 60;
type Names = Extract<CopyDiffers, { kind: 'names' }>['names'];

export function differsOf({ look, copies }: Desk, note: Note): CopyDiffers {
  if (note.what === 'link') return { kind: 'none' };
  const inside = note.what === 'folder' ? 'SKILL.md' : '';
  const files = [path.join(copies.held(note), inside), path.join(note.path, inside)];
  try {
    const [was, now] = files.map((file) => hold(file)).map(({ text, version }) => (version === null ? null : text)) as [string | null, string | null];
    if (!isSettings(look, note.path)) return { kind: 'text', was, now };
    const format = note.path.endsWith('.toml') ? 'toml' : 'json';
    const names = namesOf(readSettings(format, now ?? ''), readSettings(format, was ?? ''));
    return { kind: 'names', names: names.slice(0, most), more: names.length > most };
  } catch {
    return { kind: 'none' };
  }
}

/** Down to where the two part. A list counts as one thing. */
function namesOf(now: unknown, then: unknown, way: string[] = []): Names {
  const [before, after] = [isFields(now) ? now : {}, isFields(then) ? then : {}];
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((key): Names => {
    const name = [...way, key];
    const [a, b] = [before[key], after[key]];
    if (JSON.stringify(a) === JSON.stringify(b)) return [];
    if (isFields(a) && isFields(b)) return namesOf(a, b, name);
    return [{ name: name.join(' › '), how: a === undefined ? 'comes' : b === undefined ? 'goes' : 'changes' }];
  });
}
