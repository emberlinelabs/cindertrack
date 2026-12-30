import type { Act, FileChange, Output } from '../../protocol/events.ts';
import { fieldsOf, type Call, type Profile } from './profile.ts';
import { withWhole } from '../whole.ts';

/** What the calls of any ACP agent mean to a person. The agents name the same field differently. */

const most = 64 * 1024;
/** While a call runs its end is enough: each piece of news carries the whole text again. */
const mostRunning = 8 * 1024;

const names = {
  command: ['command', 'CommandLine', 'cmd'],
  folder: ['cwd', 'Cwd', 'workdir'],
  path: ['path', 'file_path', 'filePath', 'Path', 'AbsolutePath'],
  query: ['pattern', 'query', 'Query'],
  address: ['url', 'Url', 'uri'],
  old: ['old_string', 'oldString', 'oldText', 'Target'],
  next: ['new_string', 'newString', 'newText', 'Replacement'],
  content: ['content', 'Content'],
  wish: ['prompt', 'Prompt'],
  title: ['description', 'title'],
} as const;

/** Fields that hold what a file has before or afterwards. */
export const textNames: readonly string[] = [...names.old, ...names.next, ...names.content];

function field(call: Call, what: keyof typeof names): string | undefined {
  for (const name of names[what]) if (typeof call.input[name] === 'string') return call.input[name];
  return undefined;
}

export function actOf(call: Call, profile: Pick<Profile, 'tools' | 'madeNew' | 'named' | 'helperName'>): Act {
  const name = profile.named?.(call) ?? call.name ?? call.title ?? call.id;
  const kind = (call.kind === 'other' || call.kind === null ? profile.tools?.[name] : undefined) ?? call.kind;
  const path = field(call, 'path') ?? call.places[0];
  const command = field(call, 'command');
  if (kind === 'execute' && command !== undefined) {
    const folder = field(call, 'folder');
    const note = field(call, 'title');
    return { kind: 'run', command, ...(folder && { folder }), ...(note && { note }) };
  }
  if (kind === 'read' && path !== undefined) {
    const { offset, limit } = call.input;
    const from = typeof offset === 'number' ? offset : undefined;
    return { kind: 'read', path, ...(from !== undefined && { from }), ...(typeof limit === 'number' && { to: (from ?? 1) + limit - 1 }) };
  }
  if (kind === 'edit' || kind === 'delete') {
    const files = filesOf(call, path, kind, profile.madeNew?.(call) ?? false);
    if (files.length) return { kind: 'change', files };
  }
  if (kind === 'search') {
    const query = field(call, 'query');
    if (query !== undefined) return { kind: 'search', query, ...(path && { where: path }) };
  }
  const address = field(call, 'address');
  if (kind === 'fetch' && address !== undefined) return { kind: 'fetch', address };
  const wish = field(call, 'wish');
  if (kind === 'think' && wish !== undefined) {
    const { agent, model } = call.input;
    return {
      kind: 'helper', title: field(call, 'title') ?? name, wish,
      ...(typeof agent === 'string' && { agent: profile.helperName?.(agent) ?? agent }), ...(typeof model === 'string' && { model }),
    };
  }
  if (kind === 'todo' && Array.isArray(call.input.todos)) return { kind: 'plan', steps: stepsOf(call.input.todos) };
  return { kind: 'other', name, input: call.input };
}

const states: Record<string, 'open' | 'doing' | 'done'> = { in_progress: 'doing', completed: 'done' };

export function stepsOf(entries: unknown[]) {
  return entries.map(fieldsOf).map((entry) => ({ text: String(entry.content ?? ''), state: states[String(entry.status)] ?? ('open' as const) }));
}

function filesOf(call: Call, path: string | undefined, kind: 'edit' | 'delete', isNew: boolean): FileChange[] {
  if (call.diffs.length) {
    return call.diffs.map((diff) => ({ path: diff.path, how: typeof diff.oldText === 'string' ? 'edit' : 'new', ...diffOf(diff.oldText ?? '', diff.newText) }));
  }
  const patch = call.input.input ?? call.input.patchText;
  const patched = typeof patch === 'string' ? filesInPatch(patch) : [];
  if (patched.length > 0) return patched;
  if (path === undefined) return [];
  if (kind === 'delete') return [{ path, how: 'delete' }];
  const old = field(call, 'old');
  const next = field(call, 'next');
  // shortcut: the lines are counted from the piece, not from the file, until an agent that sends no difference matters more.
  if (old !== undefined && next !== undefined) return [{ path, how: 'edit', ...diffOf(old, next) }];
  const content = field(call, 'content');
  // Most say nothing of whether the file was there: only what it holds afterwards is known.
  return [{ path, how: isNew ? 'new' : 'edit', ...(content !== undefined && diffOf('', content)) }];
}

/**
 * The files of a patch as the tool `apply_patch` takes it. None, unless every line of it is understood: whoever is asked for a yes has to see each file,
 * and an agent also takes the name of one where it is easily overlooked, such as behind a space. What it would refuse or read more kindly is not read here.
 */
function filesInPatch(patch: string): FileChange[] {
  interface Hunk { before: string[]; after: string[] }
  const files: { path: string; how: 'new' | 'edit' | 'delete'; to?: string; hunks: Hunk[] }[] = [];
  const hows = { Add: 'new', Update: 'edit', Delete: 'delete' } as const;
  const lines = patch.trimEnd().split(/\r?\n/);
  if (lines[0] !== '*** Begin Patch' || lines.length < 2 || lines.at(-1) !== '*** End Patch') return [];
  for (const line of lines.slice(1, -1)) {
    const [, how, path] = /^\*\*\* (Add|Update|Delete) File: ([^]+)$/.exec(line) ?? [];
    const to = /^\*\*\* Move to: ([^]+)$/.exec(line)?.[1];
    const at = files.at(-1);
    const name = path ?? to;
    // For the agent the room at the end is none of the name, and what counts as room is not the same everywhere.
    if (name !== undefined && /^\p{White_Space}|\p{White_Space}$/u.test(name)) return [];
    if (path !== undefined) files.push({ path, how: hows[how as keyof typeof hows], hunks: [] });
    else if (at?.how === 'new' && line.startsWith('+')) (at.hunks[0] ??= { before: [], after: [] }).after.push(line.slice(1));
    else if (at?.how !== 'edit') return [];
    else if (to !== undefined && at.to === undefined && at.hunks.length === 0) at.to = to;
    else if (line === '@@' || line.startsWith('@@ ')) at.hunks.push({ before: [], after: [] });
    else if (line === '' || /^[ +-]/.test(line)) {
      if (at.hunks.length === 0) at.hunks.push({ before: [], after: [] });
      const hunk = at.hunks.at(-1)!;
      if (line[0] !== '+') hunk.before.push(line.slice(1));
      if (line[0] !== '-') hunk.after.push(line.slice(1));
    } else if (line !== '*** End of File') return [];
  }
  const text = (some: string[]) => some.map((line) => `${line}\n`).join('');
  return files.map(({ path, how, to, hunks }) => {
    const parts = hunks.map(({ before, after }) => diffOf(text(before), text(after)));
    const sum = (of: 'added' | 'removed') => parts.reduce((all, part) => all + (part[of] ?? 0), 0);
    const diff = parts.map((part) => part.diff).filter(Boolean).join('\n');
    return {
      ...(to === undefined ? { path, how } : { path: to, how: 'move' as const, from: path }),
      ...(parts.length > 0 && { diff: diff.length > most ? diff.slice(0, diff.lastIndexOf('\n', most)) : diff, added: sum('added'), removed: sum('removed') }),
    };
  });
}

const isLow = (text: string, at: number) => (text.charCodeAt(at) & 0xfc00) === 0xdc00;

/** Keeps beginning and end of a long text, or only the end. Never cuts a letter in two. */
export function cut(text: string, room = most, onlyEnd = false): { text: string; cut?: number } {
  if (text.length <= room) return { text };
  let from = onlyEnd ? 0 : Math.floor(room / 2);
  let to = text.length - (room - from);
  if (isLow(text, from)) from -= 1;
  if (isLow(text, to)) to += 1;
  return { text: `${text.slice(0, from)}${onlyEnd ? '' : '\n…\n'}${text.slice(to)}`, cut: to - from };
}

/** One hunk that spans all changes, with up to three lines around it. */
export function diffOf(before: string, after: string): Pick<FileChange, 'diff' | 'added' | 'removed'> {
  const a = before === '' ? [] : before.replace(/\n$/, '').split('\n');
  const b = after === '' ? [] : after.replace(/\n$/, '').split('\n');
  const shortest = Math.min(a.length, b.length);
  let top = 0;
  while (top < shortest && a[top] === b[top]) top += 1;
  let bottom = 0;
  while (bottom < shortest - top && a.at(-1 - bottom) === b.at(-1 - bottom)) bottom += 1;
  const removed = a.slice(top, a.length - bottom);
  const added = b.slice(top, b.length - bottom);
  if (!removed.length && !added.length) return { diff: '', added: 0, removed: 0 };
  const first = Math.max(0, top - 3);
  const above = a.slice(first, top).map((line) => ` ${line}`);
  const below = a.slice(a.length - bottom, a.length - bottom + 3).map((line) => ` ${line}`);
  const span = (changed: string[]) => {
    const count = above.length + changed.length + below.length;
    return `${count ? first + 1 : 0},${count}`;
  };
  const lines = [`@@ -${span(removed)} +${span(added)} @@`, ...above, ...removed.map((line) => `-${line}`), ...added.map((line) => `+${line}`), ...below];
  const whole = lines.join('\n');
  return { diff: whole.length > most ? whole.slice(0, whole.lastIndexOf('\n', most)) : whole, added: added.length, removed: removed.length };
}

export function outputOf(call: Call, running: boolean, profile: Pick<Profile, 'tidy'>): Output | undefined {
  const raw = fieldsOf(call.output);
  const spare = typeof call.output === 'string' ? call.output : [raw.output, raw.error].find((value) => typeof value === 'string');
  const { text, exitCode = fieldsOf(raw.metadata).exit ?? raw.exitCode ?? raw.exit_code } = profile.tidy?.(call.text || (spare ?? '')) ?? { text: call.text || (spare ?? '') };
  const output: Output = {
    ...(text && (running ? cut(text, mostRunning, true) : withWhole(text, cut(text)))),
    ...(typeof exitCode === 'number' && { exitCode }),
  };
  return Object.keys(output).length ? output : undefined;
}
