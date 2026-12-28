import { z } from 'zod';

import type { Act, Attachment, FileChange, Output } from '../../protocol/events.ts';
import { withWhole } from '../whole.ts';

/** What one item of a Codex turn means to a person. `state` null: Codex says only that it began or is over. */
export type Meaning =
  | { kind: 'words'; text: string }
  | { kind: 'person'; clientId: string | null; text: string; pictures: PictureSource[] }
  | { kind: 'thought'; text: string }
  | { kind: 'plan'; text: string }
  | { kind: 'folded' }
  | { kind: 'said'; text: string }
  | { kind: 'helper'; threads: string[]; how: 'began' | 'ended'; title: string | null; wish?: string; model?: string; failed: boolean }
  | { kind: 'act'; act: Act; state: 'running' | 'ok' | 'failed' | 'refused' | null; output?: Output; processId?: string }
  | { kind: 'nothing' };

/** Where a picture comes from: a file Codex wrote, or bytes in base64. */
export type PictureSource = { id: string; path: string } | { id: string; base64: string };
export type KeepPicture = (from: PictureSource) => Attachment | null;

const limit = 64 * 1024;
const encoder = new TextEncoder();
const isLow = (text: string, at: number) => (text.charCodeAt(at) & 0xfc00) === 0xdc00;

/** Keeps beginning and end of a text that is too long. */
export function cut(text: string, most = limit): { text: string; cut?: number } {
  // A letter of UTF-16 takes at most 3 bytes.
  if (text.length * 3 <= most || encoder.encode(text).length <= most) return { text };
  const half = Math.floor((most - 8) / 6);
  let from = half;
  let to = text.length - half;
  if (isLow(text, from)) from--;
  if (isLow(text, to)) to++;
  return { text: `${text.slice(0, from)}\n…\n${text.slice(to)}`, cut: to - from };
}

/** Takes `zsh -lc '…'` off a command. Whatever is not surely one quoted word stays as it is. */
export function bareCommand(command: string): string {
  const match = /^(?:\S*\/)?(?:ba|z|da)?sh -l?c ([\s\S]+)$/.exec(command);
  if (!match) return command;
  let rest = match[1]!;
  let word = '';
  while (rest) {
    const part = /^'([^']*)'|^"((?:[^"\\]|\\[\s\S])*)"|^\\([\s\S])|^([\w@%+=:,./-]+)/.exec(rest);
    if (!part) return command;
    word += part[1] ?? part[2]?.replace(/\\([$`"\\])/g, '$1') ?? part[3] ?? part[4];
    rest = rest.slice(part[0].length);
  }
  return word;
}

/** Codex gives a new or deleted file as its bare text and a changed one as a diff. */
export function diffOf(kind: string, text: string): { diff: string; added: number; removed: number } {
  if (kind === 'add' || kind === 'delete') {
    const lines = text === '' ? [] : text.replace(/\n$/, '').split('\n');
    const count = lines.length;
    const sign = kind === 'add' ? '+' : '-';
    const head = kind === 'add' ? `@@ -0,0 +1,${count} @@` : `@@ -1,${count} +0,0 @@`;
    const diff = count ? [head, ...lines.map((line) => sign + line)].join('\n') : '';
    return { diff: cut(diff).text, added: kind === 'add' ? count : 0, removed: kind === 'add' ? 0 : count };
  }
  const diff = text.replace(/\n*\nMoved to: .*$/, '').replace(/\n$/, '');
  const lines = diff.split('\n');
  return { diff: cut(diff).text, added: lines.filter((line) => line.startsWith('+')).length, removed: lines.filter((line) => line.startsWith('-')).length };
}

const ChangesSchema = z.array(z.object({ path: z.string(), kind: z.looseObject({ type: z.string(), move_path: z.string().nullish() }), diff: z.string() }));

export function filesOf(changes: unknown): FileChange[] {
  const read = ChangesSchema.safeParse(changes);
  if (!read.success) return [];
  return read.data.map(({ path, kind, diff }) => {
    const change = diffOf(kind.type, diff);
    if (kind.move_path) return { path: kind.move_path, from: path, how: 'move', ...change };
    return { path, how: kind.type === 'add' ? 'new' : kind.type === 'delete' ? 'delete' : 'edit', ...change };
  });
}

const text = z.string().nullish();
const id = z.string();
const ItemSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('agentMessage'), id, text: z.string(), memoryCitation: z.unknown().optional() }),
  z.object({ type: z.literal('userMessage'), id, clientId: text, content: z.array(z.looseObject({ type: z.string(), text, path: text, url: text })) }),
  z.object({ type: z.literal('reasoning'), id, summary: z.array(z.string()).nullish(), content: z.array(z.string()).nullish() }),
  z.object({ type: z.literal('plan'), id, text: z.string() }),
  z.object({ type: z.literal('commandExecution'), id, command: z.string(), cwd: text, processId: text, status: z.string(), aggregatedOutput: text, exitCode: z.number().nullish() }),
  z.object({ type: z.literal('fileChange'), id, changes: ChangesSchema, status: z.string() }),
  z.object({
    type: z.literal('mcpToolCall'), id, server: z.string(), tool: z.string(), status: z.string(), arguments: z.unknown().optional(),
    result: z.looseObject({ content: z.array(z.looseObject({ type: text, text, data: text })) }).nullish(), error: z.looseObject({ message: z.string() }).nullish(),
  }),
  z.object({ type: z.literal('dynamicToolCall'), id, namespace: text, tool: z.string(), status: z.string(), arguments: z.unknown().optional(), contentItems: z.array(z.looseObject({ text })).nullish() }),
  z.object({ type: z.literal('functionCallOutput'), id, namespace: text, name: z.string(), output: z.union([z.string(), z.array(z.looseObject({ text }))]) }),
  z.object({ type: z.literal('webSearch'), id, query: z.string(), action: z.looseObject({ type: z.string(), url: text, pattern: text }).nullish() }),
  z.object({ type: z.literal('imageView'), id, path: z.string() }),
  z.object({ type: z.literal('imageGeneration'), id, status: text, revisedPrompt: text, savedPath: text, result: text }),
  z.object({ type: z.literal('collabAgentToolCall'), id, tool: z.string(), status: z.string(), receiverThreadIds: z.array(z.string()), prompt: text, model: text }),
  z.object({ type: z.literal('subAgentActivity'), id, kind: z.string(), agentThreadId: z.string(), agentPath: text, model: text }),
  z.object({ type: z.literal('contextCompaction'), id }),
  z.object({ type: z.literal('enteredReviewMode'), id }),
  z.object({ type: z.literal('exitedReviewMode'), id, review: z.string() }),
  z.object({ type: z.literal('hookPrompt'), id, fragments: z.array(z.looseObject({ text: z.string() })) }),
]);

const states: Record<string, 'running' | 'ok' | 'failed' | 'refused'> = {
  inProgress: 'running', completed: 'ok', failed: 'failed', interrupted: 'failed', declined: 'refused',
};
const joined = (parts: readonly { text?: string | null }[] | null | undefined) => (parts ?? []).flatMap((part) => part.text ?? []).join('\n');

export function meaningOf(value: { id: string; type?: unknown } & Record<string, unknown>, keepPicture: KeepPicture): Meaning {
  const read = ItemSchema.safeParse(value);
  if (!read.success) {
    const { id: _, type, startedAtMs: _began, completedAtMs: _ended, ...input } = value;
    return { kind: 'act', act: { kind: 'other', name: String(type), input }, state: states[String(value.status)] ?? null };
  }
  const item = read.data;
  const act = (what: Act, state: string | null | undefined, output?: Output): Meaning => ({
    kind: 'act', act: what, state: states[state ?? ''] ?? null, ...(output && Object.keys(output).length > 0 && { output }),
  });
  const outcome = (shown: string): Output | undefined => (shown ? withWhole(shown, cut(shown)) : undefined);

  switch (item.type) {
    case 'agentMessage':
      // What Codex remembered hangs at the end as a block for programs.
      return { kind: 'words', text: item.memoryCitation ? item.text.replace(/\s*<([\w-]*citation[\w-]*)>[\s\S]*<\/\1>\s*$/, '') : item.text };
    case 'userMessage':
      return {
        kind: 'person', clientId: item.clientId ?? null, text: joined(item.content),
        pictures: item.content.flatMap(({ path, url }, at): PictureSource[] => (path ? [{ id: `${item.id}-${at}`, path }] : url?.startsWith('data:') ? [{ id: `${item.id}-${at}`, base64: url.slice(url.indexOf(',') + 1) }] : [])),
      };
    case 'reasoning':
      return { kind: 'thought', text: (item.summary?.length ? item.summary : item.content ?? []).join('\n\n') };
    case 'plan':
      return { kind: 'plan', text: item.text };
    case 'commandExecution': {
      const output = { ...(item.aggregatedOutput && withWhole(item.aggregatedOutput, cut(item.aggregatedOutput))), ...(typeof item.exitCode === 'number' && { exitCode: item.exitCode }) };
      const run = act({ kind: 'run', command: bareCommand(item.command), ...(item.cwd && { folder: item.cwd }) }, item.status, output);
      return item.processId ? { ...run, processId: item.processId } as Meaning : run;
    }
    case 'fileChange':
      return act({ kind: 'change', files: filesOf(item.changes) }, item.status);
    case 'mcpToolCall': {
      const pictures = (item.result?.content ?? []).flatMap((part, index) => (part.type === 'image' && part.data ? keepPicture({ id: `${item.id}-${index}`, base64: part.data }) ?? [] : []));
      return act({ kind: 'other', name: `${item.server}.${item.tool}`, input: item.arguments }, item.status, { ...outcome(item.error?.message ?? joined(item.result?.content)), ...(pictures.length > 0 && { pictures }) });
    }
    case 'dynamicToolCall':
      return act({ kind: 'other', name: item.namespace ? `${item.namespace}.${item.tool}` : item.tool, input: item.arguments }, item.status, outcome(joined(item.contentItems)));
    case 'functionCallOutput':
      return act({ kind: 'other', name: item.namespace ? `${item.namespace}.${item.name}` : item.name, input: null }, null, outcome(typeof item.output === 'string' ? item.output : joined(item.output)));
    case 'webSearch':
      if (item.action?.type === 'openPage' && item.action.url) return act({ kind: 'fetch', address: item.action.url }, null);
      if (item.action?.type === 'findInPage' && item.action.pattern) return act({ kind: 'search', query: item.action.pattern, ...(item.action.url && { where: item.action.url }) }, null);
      return act({ kind: 'search', query: item.query }, null);
    case 'imageView':
      return act({ kind: 'read', path: item.path }, null);
    case 'imageGeneration': {
      const picture = item.savedPath ? keepPicture({ id: item.id, path: item.savedPath }) : item.result ? keepPicture({ id: item.id, base64: item.result }) : null;
      return act({ kind: 'other', name: item.type, input: { prompt: item.revisedPrompt ?? null } }, item.status, picture ? { pictures: [picture] } : undefined);
    }
    case 'collabAgentToolCall':
      // The other tools steer helpers that are already shown.
      if (item.tool !== 'spawnAgent') return { kind: 'nothing' };
      return { kind: 'helper', threads: item.receiverThreadIds, how: 'began', title: null, failed: item.status === 'failed', ...(item.prompt && { wish: item.prompt }), ...(item.model && { model: item.model }) };
    case 'subAgentActivity':
      if (item.kind === 'interacted') return { kind: 'nothing' };
      return {
        kind: 'helper', threads: [item.agentThreadId], how: item.kind === 'started' ? 'began' : 'ended', failed: item.kind === 'interrupted',
        title: item.agentPath?.split('/').findLast(Boolean) ?? null, ...(item.model && { model: item.model }),
      };
    case 'contextCompaction':
      return { kind: 'folded' };
    case 'enteredReviewMode':
      return { kind: 'nothing' };
    case 'exitedReviewMode':
      return { kind: 'words', text: item.review };
    case 'hookPrompt':
      return { kind: 'said', text: joined(item.fragments) };
  }
}
