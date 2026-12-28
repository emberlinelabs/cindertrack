import type { Permission } from '../../protocol/commands.ts';
import type { Act, FileChange } from '../../protocol/events.ts';
import { isGuarded } from '../guarded.ts';
import { insideOf, isGoalCommand, type Where } from '../pi/judge.ts';
import { placesIn } from './acts.ts';

/** OMP asks by itself before it changes or runs something. Which of its questions get their yes without the person is decided here. */

export interface Request {
  tool: string;
  input: unknown;
  /** What its question says below the name of the tool. */
  lines: readonly string[];
  /** A command calls this tool. */
  isNested: boolean;
  /** The mode raised the question. Else a rule of the person, a closed folder or a check of OMP insists on it. */
  isOfMode: boolean;
}

/** What makes OMP start or allow something at its next start: its own, and what it takes from other agents. In small letters. */
const starts = new Set(['.omp', '.claude', '.codex', '.opencode', 'mcp.json', '.mcp.json', 'opencode.json', 'opencode.jsonc', '.env']);

/**
 * OMP takes brackets, marks, quotes and colons off a path, or reads more out of them, and behind a link `..` leads elsewhere than it reads. Only one
 * that can be read in no other way is judged here.
 */
const isPlain = (place: unknown): place is string => typeof place === 'string' && /^[\p{L}\p{N}._/-][\p{L}\p{N}\p{M}._/ @()[\]+,=-]*$/u.test(place) && !place.endsWith(' ') && !place.split('/').includes('..');

/** All files that a call of `edit` names, where one is moved to as well. */
const namedIn = ({ path, input, edits }: Record<string, unknown>): unknown[] =>
  [path, ...(typeof input === 'string' ? placesIn(input) : []), ...(Array.isArray(edits) ? edits.map((one) => one?.rename) : [])].filter((place) => place !== undefined && place !== null);

/** What the question says will be changed or read, however it is written: to look for what is closed, so rather a place too many than one too few. */
export function placesAsked(tool: string, lines: readonly string[]): string[] {
  const all = lines.join('\n');
  const bare = (place: string) => place.replace(/^\[([^]*?)(?:#[^\]]*)?\]$/, '$1').replace(/^:(?=[/~.])/, '');
  // Behind it stands what is written, which may read like a path too.
  if (tool === 'write' || tool === 'read') return [...all.matchAll(/^Path: ([^]*?)(?:\nContent:|(?![^]))/gm)].slice(0, 1).map(([, place]) => bare(place!));
  if (tool !== 'edit' && tool !== 'lsp') return [];
  const [, ...rows] = all.split(/^(?:File|Move): /m);
  const pieces = rows.flatMap((row) => row.replace(/\n$/, '').split(' → '));
  // A line break in one path makes it look like two.
  return [...new Set([...pieces, all.replace(/^[^]*?^File: /m, '')].map(bare))];
}

const fieldsOf = (input: unknown) => (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
/** What the question says of the call. Where OMP insists on it, its reason stands above that. */
const saidIn = ({ lines, isOfMode }: Request) => (isOfMode ? lines.join('\n') : lines.join('\n').replace(/^Reason: [^]*?\n(?=(?:Command|Path|File): )/, ''));
/** OMP cuts what is long, and says how much. */
const cut = (text: unknown) => (typeof text === 'string' && text.length > 2000 ? `${text.slice(0, 2000)}[…${text.length - 2000}ch elided…]` : text);
const withoutSpace = (text: string) => text.replace(/[\s\p{Cc}]/gu, '');

/**
 * Whether the question says what the call says, and nothing else: an extension may have changed it in between, or nobody here can read its form. OMP
 * does what the question says.
 */
export function saysTheSame(request: Request): boolean {
  const { tool, input } = request;
  const given = fieldsOf(input);
  const said = saidIn(request);
  if (tool === 'bash') return said === `Command: ${cut(given.command)}`;
  if (tool === 'write') {
    const head = `Path: ${cut(given.path)}\nContent:\n`;
    return said.startsWith(head) && withoutSpace(said.slice(head.length)) === withoutSpace(String(cut(given.content ?? '')));
  }
  // Another tool may say it in its own way. Only its plain arguments, or none, are known to be no more than the call.
  if (tool !== 'edit') return ['', `Arguments:\n${cut(JSON.stringify(input, null, 2))}`].includes(said.replace(/^Origin: MCP server tool(?:\n|$)/, ''));
  const named = namedIn(given).map((place) => `File: ${cut(place)}`);
  return named.length > 0 && sameOnes(said.split('\n'), named);
}

/**
 * What the person is shown where the call says something else: what OMP is about to do, in its own words too, and what else is known of the call, such
 * as a patch. `act`: that of the call, which stays for a tool that is not known here.
 */
export function asAsked(request: Request, act: Act, place: (path: string) => string): { act: Act; input: unknown; reason: string } {
  const { tool, input, lines } = request;
  const question = lines.join('\n');
  if (!['bash', 'write', 'edit'].includes(tool)) return { act, input, reason: question };
  const { path: _, content: __, command, ...rest } = fieldsOf(input);
  const asked = actAsked(request, place);
  // What will be written may be long, and has a place of its own on the card.
  const [reason = question, written] = tool === 'write' ? (/^([^]*?)\nContent:\n([^]*)$/.exec(question)?.slice(1) ?? []) : [];
  return { act: asked, input: { ...rest, ...(command !== undefined && asked.kind !== 'run' && { command }), ...(written !== undefined && { content: written }) }, reason };
}

/** Only what can be read in one way is told as an act; anything else is a tool with OMP's words. */
function actAsked(request: Request, place: (path: string) => string): Act {
  const { tool } = request;
  const said = saidIn(request);
  const command = tool === 'bash' && !said.includes('ch elided…]') ? /^Command: ([^]+)$/.exec(said)?.[1] : undefined;
  if (command) return { kind: 'run', command };
  const rows = tool === 'edit' ? said.split('\n') : tool === 'write' ? (/^Path: .+(?=\nContent:)/.exec(said) ?? []) : [];
  const files = rows.flatMap((row): FileChange[] => {
    const [, from, to] = /^Move: (.+) → (.+)$/.exec(row) ?? [];
    if (from !== undefined) return isPlain(from) && isPlain(to) ? [{ path: place(to), from: place(from), how: 'move' }] : [];
    const path = /^(?:Path|File): (.+)$/.exec(row)?.[1];
    return isPlain(path) ? [{ path: place(path), how: 'edit' }] : [];
  });
  return files.length > 0 && files.length === rows.length ? { kind: 'change', files } : { kind: 'other', name: tool, input: { details: request.lines.join('\n') } };
}

export function goesUnasked(permission: Permission, request: Request, where: Pick<Where, 'folder' | 'moreFolders' | 'home' | 'goalTools'>): boolean {
  const { tool, input, isNested, isOfMode } = request;
  if (!isOfMode) return false;
  if (permission === 'free') return true;
  if (isNested || !saysTheSame(request)) return false;
  const given = fieldsOf(input);
  if (tool === 'bash') return where.goalTools && isGoalCommand(given.command) && Object.keys(given).every((name) => ['command', 'timeout', 'i'].includes(name));
  if (permission !== 'edits' || (tool !== 'write' && tool !== 'edit')) return false;
  return (tool === 'write' ? [given.path] : namedIn(given)).every((place) => {
    const inside = isPlain(place) ? insideOf(place, where) : null;
    return inside !== null && !isGuarded(inside, starts);
  });
}

const sameOnes = (some: readonly string[], others: readonly string[]) => some.every((one) => others.includes(one)) && others.every((one) => some.includes(one));
