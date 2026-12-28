import path from 'node:path';

import type { Act, FileChange, Output } from '../../protocol/events.ts';
import { placeOf } from './judge.ts';
import { withWhole } from '../whole.ts';

/** What Pi's tools do, in the words of the protocol. */

export interface Desk {
  folder: string;
  home: string;
  /** The text of a file as it is now; null: there is none; undefined: it is there and is not shown (a picture, too large). */
  textOf(place: string): string | null | undefined;
}

const most = 64 * 1024;
/** While a command runs its end is enough: each piece of news carries the whole text again. */
const mostWhileRunning = 8 * 1024;

type Input = Record<string, any>;
const isText = (value: unknown): value is string => typeof value === 'string';

export function actOf(tool: string, input: unknown, desk: Desk): Act {
  const given = (input && typeof input === 'object' ? input : {}) as Input;
  const place = (value: unknown) => placeOf(value, desk.folder, desk.home) ?? String(value);
  if ((tool === 'bash' || tool === 'powershell') && isText(given.command)) return { kind: 'run', command: given.command };
  if (tool === 'ls') return { kind: 'read', path: place(given.path ?? '.') };
  if (tool === 'read' && isText(given.path)) {
    const from = typeof given.offset === 'number' ? given.offset : undefined;
    const to = typeof given.limit === 'number' ? (from ?? 1) + given.limit - 1 : undefined;
    return { kind: 'read', path: place(given.path), ...(from !== undefined && { from }), ...(to !== undefined && { to }) };
  }
  if ((tool === 'grep' || tool === 'find') && isText(given.pattern)) {
    return { kind: 'search', query: given.pattern, ...(isText(given.path) && { where: place(given.path) }) };
  }
  if (tool === 'write' && isText(given.path) && isText(given.content)) {
    return { kind: 'change', files: [changeOf(place(given.path), desk, () => given.content)] };
  }
  if (tool === 'edit' && isText(given.path) && Array.isArray(given.edits)) {
    return { kind: 'change', files: [changeOf(place(given.path), desk, (before) => edited(before, given.edits))] };
  }
  return { kind: 'other', name: tool, input };
}

function changeOf(place: string, desk: Desk, next: (before: string) => string | null): FileChange {
  const before = desk.textOf(place);
  const after = before === undefined ? null : next(before ?? '');
  return { path: place, how: before === null ? 'new' : 'edit', ...(after !== null && diffOf(before ?? '', after)) };
}

/** The text with all edits made; null when Pi will have to look closer than word by word. */
function edited(before: string, edits: Input[]): string | null {
  const places: { at: number; old: string; next: string }[] = [];
  for (const edit of edits) {
    if (!isText(edit?.oldText) || !isText(edit.newText) || !edit.oldText) return null;
    const at = before.indexOf(edit.oldText);
    if (at < 0) return null;
    places.push({ at, old: edit.oldText, next: edit.newText });
  }
  let text = before;
  for (const { at, old, next } of places.sort((a, b) => b.at - a.at)) text = text.slice(0, at) + next + text.slice(at + old.length);
  return text;
}

const linesOf = (text: string): string[] => {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  else lines[lines.length - 1] += '\n\\ No newline at end of file';
  return lines;
};

/** One hunk from the first changed line to the last, with three lines around it. */
export function diffOf(before: string, after: string): Pick<FileChange, 'diff' | 'added' | 'removed'> {
  const old = linesOf(before);
  const next = linesOf(after);
  let start = 0;
  while (start < old.length && start < next.length && old[start] === next[start]) start++;
  let same = 0;
  while (same < old.length - start && same < next.length - start && old[old.length - 1 - same] === next[next.length - 1 - same]) same++;
  const gone = old.slice(start, old.length - same);
  const come = next.slice(start, next.length - same);
  if (!gone.length && !come.length) return { diff: '', added: 0, removed: 0 };
  const head = old.slice(Math.max(0, start - 3), start);
  const tail = old.slice(old.length - same, old.length - same + 3);
  const range = (count: number) => `${start - head.length + (count ? 1 : 0)},${count}`;
  const around = head.length + tail.length;
  const lines = [`@@ -${range(gone.length + around)} +${range(come.length + around)} @@`];
  lines.push(...head.map((line) => ` ${line}`), ...gone.map((line) => `-${line}`), ...come.map((line) => `+${line}`), ...tail.map((line) => ` ${line}`));
  return { diff: cutDiff(`${lines.join('\n')}\n`), added: come.length, removed: gone.length };
}

export const cutDiff = (diff: string) => (diff.length > most ? diff.slice(0, diff.lastIndexOf('\n', most) + 1) : diff);

/** The act once Pi has done it: an edit comes back as the patch that was really made. */
export function actDone(act: Act, result: unknown): Act {
  const patch = (result as Input | null)?.details?.patch;
  if (act.kind !== 'change' || !isText(patch)) return act;
  const hunks = patch.slice(Math.max(0, patch.search(/^@@/m)));
  const count = (sign: string) => hunks.split('\n').filter((line) => line.startsWith(sign)).length;
  return { kind: 'change', files: [{ ...act.files[0]!, diff: cutDiff(hunks), added: count('+'), removed: count('-') }] };
}

export function outputOf(act: Act, result: unknown, running: boolean): Output | undefined {
  const given = (result && typeof result === 'object' ? result : {}) as Input;
  const parts: Input[] = Array.isArray(given.content) ? given.content : [];
  const written = parts.filter((part) => isText(part?.text)).map((part) => part.text).join('\n');
  const output: Output = {};
  if (act.kind === 'run') {
    const structured = given.structuredContent;
    const code = structured?.exit_code ?? /Command exited with code (\d+)\s*$/.exec(written)?.[1];
    Object.assign(output, cutMiddle(isText(structured?.output) ? structured.output : written, running));
    if (code !== undefined && code !== null) output.exitCode = Number(code);
  } else Object.assign(output, cutMiddle(written, running));
  const picture = parts.find((part) => part?.type === 'image' && isText(part.data) && isText(part.mimeType));
  // shortcut: only a picture that is a file already can be shown, until the contract names a folder for others.
  if (picture && act.kind === 'read') {
    output.pictures = [{ name: path.basename(act.path), mime: picture.mimeType, path: act.path, bytes: Math.floor((picture.data.length * 3) / 4) }];
  }
  return Object.keys(output).length ? output : undefined;
}

function cutMiddle(text: string, running: boolean): Pick<Output, 'text' | 'cut' | 'whole'> {
  if (!text) return {};
  const room = running ? mostWhileRunning : most;
  if (text.length <= room) return { text };
  // A letter of two halves is not cut in two.
  const half = (at: number) => (/[\uDC00-\uDFFF]/.test(text[at]!) ? at + 1 : at);
  const head = running ? 0 : half(room / 2);
  const tail = half(text.length - (running ? room : room / 2));
  const given = { text: text.slice(0, head) + (running ? '' : '\n…\n') + text.slice(tail), cut: tail - head };
  return running ? given : withWhole(text, given);
}
