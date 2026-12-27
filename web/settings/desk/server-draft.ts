import type { Server, ServerLine } from '../../../protocol/agent-files.ts';
import { lineOf, wordsOf } from '../../../protocol/shell-words.ts';

/** A tool server as it is written in the form: a command is one line, variables and headers a line each. */
export interface Draft {
  name: string;
  kind: 'command' | 'address';
  line: string;
  env: string;
  folder: string;
  address: string;
  headers: string;
  stream: 'http' | 'sse' | 'ws';
}
export type Wrong = 'line' | 'env' | 'address' | 'headers';
export const emptyDraft: Draft = { name: '', kind: 'command', line: '', env: '', folder: '', address: '', headers: '', stream: 'http' };

const linesOf = (pairs: Record<string, string> = {}, between: string) => Object.entries(pairs).map(([name, value]) => name + between + value).join('\n');

export const draftOf = (name: string, { command, args = [], env, folder = '', address, headers, stream }: ServerLine['server']): Draft => ({
  name, kind: address === undefined ? 'command' : 'address', line: command === undefined ? '' : lineOf([command, ...args]), env: linesOf(env, '='), folder, address: address ?? '', headers: linesOf(headers, ': '), stream: stream ?? 'http',
});

/** Null: one of the lines has no name. */
function pairsOf(text: string, form: RegExp): Record<string, string> | null {
  const pairs: Record<string, string> = {};
  for (const line of text.split('\n').map((one) => one.trim())) {
    if (line === '' || line.startsWith('#')) continue;
    const [, name, value] = form.exec(line) ?? [];
    if (!name) return null;
    // As in a file of variables, where quotes stand around the value and do not belong to it.
    pairs[name] = /^(["']).*\1$/.test(value!) && value!.length > 1 ? value!.slice(1, -1) : value!;
  }
  return pairs;
}
const some = (pairs: Record<string, string>) => Object.keys(pairs).length > 0;

/** What is sent to the core, or what is wrong with it. */
export function serverOf(draft: Draft): { server: Server } | { wrong: Wrong } {
  if (draft.kind === 'command') {
    const [command, ...args] = wordsOf(draft.line.trim()) ?? [];
    if (!command) return { wrong: 'line' };
    const env = pairsOf(draft.env, /^(?:export\s+)?([A-Za-z_][\w.-]*)=(.*)$/);
    if (!env) return { wrong: 'env' };
    return { server: { command, ...(args.length > 0 && { args }), ...(some(env) && { env }), ...(draft.folder.trim() && { folder: draft.folder.trim() }) } };
  }
  const address = draft.address.trim();
  if (!/^(?:https?|wss?):\/\/[^\s/]|^\$\{/.test(address)) return { wrong: 'address' };
  const headers = pairsOf(draft.headers, /^([\w-]+)\s*:\s*(.*)$/);
  if (!headers) return { wrong: 'headers' };
  return { server: { address, ...(some(headers) && { headers }), ...(draft.stream !== 'http' && { stream: draft.stream }) } };
}
