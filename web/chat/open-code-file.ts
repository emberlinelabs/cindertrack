import { z } from 'zod';
import type { Act } from '../../protocol/events.ts';
import type { Item, ItemOf } from '../../protocol/items.ts';
import type { TakenOut } from '../../protocol/talk.ts';
import type { ChatLine } from '../../protocol/wire.ts';

/** A chat in the form in which OpenCode 2 hands out its own and takes them in (`opencode session export`, `import`): so it goes from one to the other. */

const kindOf = { run: 'shell', read: 'read', change: 'edit', search: 'grep', fetch: 'webfetch', helper: 'subagent', plan: 'todowrite' } as const;

/** The tool of OpenCode that comes nearest, with what it was given. */
function callOf(act: Act): { name: string; input: unknown; files?: { file: string; patch: string }[] } {
  switch (act.kind) {
    case 'run': return { name: kindOf.run, input: { command: act.command, ...(act.note && { description: act.note }) } };
    case 'read': return { name: kindOf.read, input: { path: act.path } };
    case 'change': return { name: kindOf.change, input: { path: act.files[0]?.path ?? '' }, files: act.files.flatMap(({ path, diff }) => (diff ? [{ file: path, patch: diff.startsWith('@@') ? `--- ${path}\n+++ ${path}\n${diff}` : diff }] : [])) };
    case 'search': return { name: kindOf.search, input: { pattern: act.query, ...(act.where && { path: act.where }) } };
    case 'fetch': return { name: kindOf.fetch, input: { url: act.address } };
    case 'helper': return { name: kindOf.helper, input: { description: act.title, ...(act.wish && { prompt: act.wish }) } };
    case 'plan': return { name: kindOf.plan, input: { todos: act.steps.map(({ text, state }) => ({ content: text, status: state })) } };
    case 'other': return { name: act.name, input: act.input ?? {} };
  }
}

/** What helpers did stands inside their act and is left out, as OpenCode keeps it in sessions of their own. `files`: the pictures of the chat, by their path. */
export function asOpenCode(chat: Pick<ChatLine, 'id' | 'title' | 'folder' | 'createdAt' | 'changedAt'>, rows: Item[], files: ReadonlyMap<string, { address: string }>): string {
  const messages: object[] = [];
  let turn: ItemOf<'turn'> | null = null;
  let answer: { content: object[] } | null = null;
  const close = () => {
    if (turn) messages.push({ id: `${turn.itemId}-over`, type: 'idle', outcome: turn.body.how === 'done' ? 'succeeded' : 'failed', time: { created: turn.body.endedAt ?? turn.at } });
    turn = answer = null;
  };
  const add = (item: Item, part: object) => {
    if (!answer) messages.push((answer = { id: `${item.itemId}-answer`, type: 'assistant', time: { created: item.at }, content: [] } as { content: object[] }));
    answer.content.push(part);
  };
  for (const item of rows) {
    if (item.parent) continue;
    if (item.kind === 'turn') {
      close();
      turn = item;
    } else if (item.kind === 'words' && item.body.who === 'person') {
      if (turn && item.turnId !== turn.itemId) close();
      answer = null;
      const its = item.body.files.map(({ path, name, mime }) => ({ name, mime, ...(files.has(path) && { data: files.get(path)!.address.split(',')[1] }) }));
      messages.push({ id: item.itemId, type: 'user', text: item.body.text, ...(its.length > 0 && { files: its }), time: { created: item.at } });
    } else if (item.kind === 'words') add(item, { type: 'text', text: item.body.text });
    else if (item.kind === 'thought') add(item, { type: 'reasoning', text: item.body.text });
    else if (item.kind === 'act') {
      const { name, input, files: patches } = callOf(item.body.act);
      const text = item.body.output?.text ?? '';
      const isWell = item.body.state === 'ok';
      add(item, { type: 'tool', id: item.itemId, name, state: { status: isWell ? 'completed' : 'error', input, ...(isWell ? { content: text ? [{ type: 'text', text }] : [] } : { error: { message: text || item.body.state } }), metadata: { ...(patches && { files: patches }) } } });
    }
  }
  close();
  return JSON.stringify({ info: { id: chat.id, title: chat.title, location: { directory: chat.folder }, time: { created: chat.createdAt, updated: chat.changedAt } }, messages }, null, 1);
}

const some = z.looseObject({});
const FileSchema = z.object({
  info: z.looseObject({ title: z.string().optional(), location: z.looseObject({ directory: z.string() }).optional() }),
  messages: z.array(z.looseObject({ id: z.string().optional(), type: z.string(), text: z.string().optional(), content: z.array(some).optional(), files: z.array(some).optional(), outcome: z.string().optional(), time: z.looseObject({ created: z.number() }).optional() })),
});
const textIn = (value: unknown): string => (typeof value === 'string' ? value : '');

function actOf(name: string, input: Record<string, unknown>, metadata: Record<string, unknown>, folder: string): Act {
  const place = (path: unknown) => { const one = textIn(path); return one === '' || one.startsWith('/') || /^[a-z]:/i.test(one) ? one : `${folder}/${one}`; };
  if (name === 'shell' || name === 'bash') return { kind: 'run', command: textIn(input.command), ...(textIn(input.description) && { note: textIn(input.description) }) };
  if (name === 'read') return { kind: 'read', path: place(input.path ?? input.filePath) };
  if (name === 'grep' || name === 'glob') return { kind: 'search', query: textIn(input.pattern) };
  if (name === 'webfetch') return { kind: 'fetch', address: textIn(input.url) };
  if (name === 'edit' || name === 'write' || name === 'patch') {
    const patches = Array.isArray(metadata.files) ? (metadata.files as Record<string, unknown>[]) : [];
    const files = patches.map(({ file, patch }) => ({ path: place(file), how: 'edit' as const, ...(textIn(patch).includes('@@') && { diff: textIn(patch).slice(textIn(patch).indexOf('@@')) }) }));
    return { kind: 'change', files: files.length > 0 ? files : [{ path: place(input.path ?? input.filePath), how: 'edit' }] };
  }
  return { kind: 'other', name, input };
}

export const isOpenCode = (given: unknown): boolean => FileSchema.safeParse(given).success;

/** Null: this is no session of OpenCode. `adapter`: who goes on with it; it begins anew and is told what was said. */
export function fromOpenCode(given: unknown, adapter: string, options: ChatLine['options']): TakenOut | null {
  const read = FileSchema.safeParse(given);
  if (!read.success) return null;
  const { info, messages } = read.data;
  const folder = info.location?.directory ?? '/';
  const items: Item[] = [];
  const files: TakenOut['files'] = [];
  const nothing = { input: 0, cacheRead: 0, cacheWritten: 0, output: 0 };
  let turn: ItemOf<'turn'> | null = null;
  let at = 0;
  const put = (id: string, kind: Item['kind'], body: unknown): Item => {
    const seq = items.length + 1;
    const item = { itemId: `taken/${id}`, firstSeq: seq, lastSeq: seq, at, turnId: kind === 'turn' || (kind === 'words' && !turn) ? null : (turn?.itemId ?? null), parent: null, kind, body } as Item;
    items.push(item);
    return item;
  };
  for (const [index, message] of messages.entries()) {
    at = message.time?.created ?? at;
    const id = `${index}`;
    if (message.type === 'user') {
      const its = (message.files ?? []).flatMap((one, n) => {
        const [name, mime, data] = [textIn(one.name) || 'file', textIn(one.mime), textIn(one.data)];
        if (!data || !z.base64().safeParse(data).success) return [];
        const path = `/taken/${id}-${n}/${name}`;
        files.push({ path, name, mime, data });
        return [{ path, name, mime, bytes: Math.floor((data.length * 3) / 4) }];
      });
      put(id, 'words', { who: 'person', text: message.text ?? '', files: its });
      turn ??= put(`${id}-turn`, 'turn', { woken: false, endedAt: at, how: 'done', used: nothing }) as ItemOf<'turn'>;
    } else if (message.type === 'assistant') {
      turn ??= put(`${id}-turn`, 'turn', { woken: true, endedAt: at, how: 'done', used: nothing }) as ItemOf<'turn'>;
      for (const [n, part] of (message.content ?? []).entries()) {
        const one = `${id}-${n}`;
        if (part.type === 'text') put(one, 'words', { who: 'agent', text: textIn(part.text), files: [] });
        else if (part.type === 'reasoning') put(one, 'thought', { text: textIn(part.text) });
        else if (part.type === 'tool') {
          const state = (part.state ?? {}) as Record<string, unknown>;
          const text = state.status === 'error' ? textIn((state.error as Record<string, unknown> | undefined)?.message) : (Array.isArray(state.content) ? state.content : []).map((piece) => textIn((piece as Record<string, unknown>).text)).join('');
          put(one, 'act', { act: actOf(textIn(part.name) || 'tool', (state.input ?? {}) as Record<string, unknown>, (state.metadata ?? {}) as Record<string, unknown>, folder), state: state.status === 'error' ? 'failed' : 'ok', endedAt: at, ...(text && { output: { text } }) });
        }
      }
      turn.body.endedAt = at;
    } else if (message.type === 'idle' && turn) {
      turn.body.endedAt = Math.max(at, turn.at);
      if (message.outcome !== 'succeeded') turn.body.how = 'stopped';
      turn = null;
    }
  }
  return { format: 'cindertrack-chat', version: 1, title: info.title || 'OpenCode', adapter, options, at: Date.now(), items, files };
}
