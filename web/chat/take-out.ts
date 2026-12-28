import type { Act, Attachment } from '../../protocol/events.ts';
import type { Item, ItemOf } from '../../protocol/items.ts';
import { TakenInSchema, TakenOutSchema, type TakenOut } from '../../protocol/talk.ts';
import { PageSchema, type ChatLine } from '../../protocol/wire.ts';
import { newId } from '../../protocol/ids.ts';
import { idBeside } from '../../protocol/machines.ts';
import { wordsOf } from '../../protocol/reply.ts';
import { AgentsSchema } from '../../protocol/services.ts';
import { late } from '../frame/late.ts';
import { ask } from '../live/ask.ts';
import { wayBeside } from '../live/machines.ts';
import { facts, t } from '../words/words.ts';
import { sentenceOf, fieldsOf } from './act-words.ts';
import { fileAddress, leadsTo, nameOf } from './links.ts';
import { withMeantLines } from './meant-lines.ts';
import { asOpenCode, fromOpenCode, isOpenCode } from './open-code-file.ts';
import { plain } from './printed.ts';
import { turnReader } from './turns.ts';
import { toCore } from '../live/key.ts';

export type Kind = 'page' | 'markdown' | 'file' | 'open-code';
/** A picture or file as it stands in one file: `data:` with everything in it. */
export type Within = ReadonlyMap<string, { name: string; address: string }>;

/** Every row of a chat, oldest first. It fails rather than leave some out. */
async function allRows(chatId: string): Promise<Item[]> {
  const rows: Item[] = [];
  let before = Number.MAX_SAFE_INTEGER;
  let epoch: number | null = null;
  for (;;) {
    const page = await ask(PageSchema, `/api/chats/${encodeURIComponent(chatId)}/items?before=${before}&limit=200`);
    // Taken back in the middle of it: these rows are of two chats.
    if (epoch !== null && page.epoch !== epoch) return allRows(chatId);
    epoch = page.epoch;
    rows.unshift(...page.items);
    if (!page.more) return rows;
    before = page.items[0]!.firstSeq;
  }
}

/** The pictures in the words of an answer that lie on this computer, as they are written there. */
const inWords = (text: string): string[] => [...text.matchAll(/!\[[^\]\n]*\]\(<?([^)>\n]+?)>?\)/g)].map(([, path]) => path!).filter((path) => !leadsTo(path) && !path.startsWith('data:'));

function filesOf(rows: Item[]): Map<string, Pick<Attachment, 'name' | 'mime'>> {
  const files = new Map<string, Pick<Attachment, 'name' | 'mime'>>();
  const add = (some: Attachment[] = []) => some.forEach(({ path, name, mime }) => files.set(path, { name, mime }));
  for (const { kind, body } of rows) {
    if (kind === 'words') {
      add(body.files);
      if (body.who === 'agent') for (const path of inWords(body.text)) if (!files.has(path)) files.set(path, { name: nameOf(path), mime: '' });
    }
    if (kind === 'act') add(body.output?.pictures);
    if (kind === 'ask' && 'pictures' in body.ask) add(body.ask.pictures);
  }
  return files;
}

const addressOf = (chat: ChatLine, path: string): string => fileAddress({ chatId: chat.id, projectId: chat.projectId }, safe(path).replace(/^file:\/\//, ''));
const safe = (path: string) => {
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
};

const read = (blob: Blob): Promise<string> =>
  new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result as string);
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(blob);
  });

/** All that can be got. One that is not on the computer any more is missing here as it is in the chat; how many says `missing`. */
async function fetched(chat: ChatLine, rows: Item[]): Promise<{ within: Within; missing: number }> {
  const within = new Map<string, { name: string; address: string }>();
  let missing = 0;
  for (const [path, { name, mime }] of filesOf(rows)) {
    const answer = await toCore(addressOf(chat, path));
    if (!answer.ok) {
      missing++;
      continue;
    }
    const blob = await answer.blob();
    within.set(path, { name, address: await read(mime ? new Blob([blob], { type: mime }) : blob) });
  }
  return { within, missing };
}

/** A fence that is longer than any in the text. */
function fenced(text: string, language = ''): string {
  const longest = Math.max(2, ...[...text.matchAll(/^\s*(`{3,})/gm)].map(([, fence]) => fence!.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${language}\n${text.replace(/\n$/, '')}\n${fence}`;
}

/** What an act was given and what came of it, as pieces of text with their language. */
export function insideOf({ body: { act, output } }: ItemOf<'act'>): { text: string; language: string }[] {
  const given = (one: Act): { text: string; language: string }[] => {
    switch (one.kind) {
      case 'run':
        return one.command.includes('\n') ? [{ text: one.command, language: 'bash' }] : [];
      case 'change':
        return one.files.flatMap(({ diff }) => (diff ? [{ text: diff, language: 'diff' }] : []));
      case 'other':
        return fieldsOf(one.input).map(({ name, value }) => ({ text: name ? `${name}: ${value}` : value, language: '' }));
      case 'helper':
        return one.wish ? [{ text: one.wish, language: '' }] : [];
      default:
        return [];
    }
  };
  return [...given(act), ...(output?.text ? [{ text: plain(output.text), language: '' }] : [])];
}

const when = (at: number) => new Date(at).toLocaleString();

/** Markdown of the whole chat: what was said as it was written, what was done folded away (`<details>`, which most readers know). */
export function asMarkdown(chat: Pick<ChatLine, 'title'>, agent: string, rows: Item[], thoughts: boolean): string {
  const out = [`# ${chat.title}`];
  for (const turn of turnReader(thoughts)(rows)) {
    for (const item of turn.items) {
      if (item.kind === 'words' && (item.body.text.trim() || item.body.files.length > 0)) {
        const files = item.body.files.map(({ name }) => `- ${name}`).join('\n');
        const isPerson = item.body.who === 'person';
        const text = withMeantLines(wordsOf(item.body.text));
        if (item.parent) out.push(text.replaceAll(/^/gm, '> '));
        else out.push([...(isPerson ? [`## ${t('chat.takeOut.you')}, ${when(item.at)}`] : [`### ${agent}`]), text, files].filter(Boolean).join('\n\n'));
      } else if (item.kind === 'thought' && thoughts && item.body.text.trim()) {
        out.push(`<details><summary>${t('chat.thought')}</summary>\n\n${item.body.text}\n\n</details>`);
      } else if (item.kind === 'act') {
        const inside = insideOf(item).map(({ text, language }) => fenced(text, language));
        const line = sentenceOf(item).replaceAll('<', '&lt;') + (item.body.state === 'failed' ? `, ${t('act.failed')}` : '');
        out.push(inside.length > 0 ? `<details><summary>${line}</summary>\n\n${inside.join('\n\n')}\n\n</details>` : `*${line}*`);
      } else if (item.kind === 'ask') {
        out.push(...askedIn(item).map(({ question, reply }) => `**${question}**${reply ? `\n\n${reply}` : ''}`));
      } else if (item.kind === 'said') {
        out.push(`*${item.body.text}*`);
      } else if (item.kind === 'folded' && item.body.reason === 'cleared') {
        out.push(`*${t('afresh.cleared')}*`);
      }
    }
  }
  return `${out.join('\n\n')}\n`;
}

/** Questions with what was answered. A permission is part of its act; a secret was kept nowhere. */
export function askedIn({ body: { ask: it, answer } }: ItemOf<'ask'>): { question: string; reply: string }[] {
  if (it.kind === 'permission') return [];
  if (it.kind === 'plan') return [{ question: it.text, reply: answer?.kind === 'plan' ? [t(answer.agreed ? 'act.agreed' : 'act.sentBack'), answer.note].filter(Boolean).join(': ') : '' }];
  if (it.kind === 'form') return [{ question: it.text, reply: '' }];
  return it.questions.map(({ id, text, options, secret }) => {
    const reply = answer?.kind === 'replies' ? answer.replies[id] : undefined;
    const labels = reply?.options.map((one) => options.find((option) => option.id === one)?.label ?? one) ?? [];
    return { question: text, reply: secret ? '' : facts(...labels, reply?.text) };
  });
}

const typeOf = { page: 'text/html', markdown: 'text/markdown', file: 'application/json', 'open-code': 'application/json' } as const;
const endingOf = { page: 'html', markdown: 'md', file: 'cindertrack.json', 'open-code': 'opencode.json' } as const;

/** One file with the whole chat. */
export async function takeOut(chat: ChatLine, agent: string, kind: Kind, thoughts: boolean): Promise<{ name: string; blob: Blob; missing: number }> {
  const rows = await allRows(chat.id);
  const name = `${chat.title.normalize('NFC').replaceAll(/[\\/:*?"<>|\0-\x1f\s]+/g, ' ').trim().slice(0, 80) || 'chat'}.${endingOf[kind]}`;
  const { within, missing } = kind === 'markdown' ? { within: new Map() as Within, missing: 0 } : await fetched(chat, rows);
  let text: string;
  if (kind === 'markdown') text = asMarkdown(chat, agent, rows, thoughts);
  else if (kind === 'open-code') text = asOpenCode(chat, rows, within);
  else if (kind === 'page') text = await (await late(() => import('./take-out-page.tsx'))).asPage({ title: chat.title, agent, rows, within, thoughts });
  else {
    const files = [...within].flatMap(([path, { name: called, address }]) => {
      const cut = address.indexOf(',');
      // A path that begins in a folder means nothing in another one.
      return path.startsWith('/') || /^[a-z]:\\/i.test(path) ? [{ path, name: called, mime: address.slice(5, cut).split(';')[0]!, data: address.slice(cut + 1) }] : [];
    });
    text = JSON.stringify({ format: 'cindertrack-chat', version: 1, title: chat.title, adapter: chat.adapter, options: chat.options, at: Date.now(), items: rows, files } satisfies TakenOut);
  }
  return { name, blob: new Blob([text], { type: `${typeOf[kind]};charset=utf-8` }), missing };
}

/** The agent a new chat of this project begins with goes on with it. */
async function takenFromOpenCode(projectId: string, given: unknown): Promise<TakenOut | null> {
  if (!isOpenCode(given)) return null;
  const { agents, first } = await ask(AgentsSchema, wayBeside(projectId, `/api/agents?project=${encodeURIComponent(projectId)}`));
  const agent = agents.find(({ id }) => id === first) ?? agents[0];
  return agent ? fromOpenCode(given, agent.id, agent.start) : null;
}

/** Reads a chat in that was taken out, here or by OpenCode. Gives back the id of the new chat. */
export async function takeIn(projectId: string, file: Blob): Promise<string> {
  let given: unknown;
  try {
    given = JSON.parse(await file.text());
  } catch {
    given = null;
  }
  const own = TakenOutSchema.safeParse(given);
  const read = own.success ? own : TakenOutSchema.safeParse(await takenFromOpenCode(projectId, given));
  if (!read.success) throw new Error(t('chat.takeOut.noChat'));
  const { chatId } = await ask(TakenInSchema, `/api/projects/${encodeURIComponent(projectId)}/take-in?chat=${encodeURIComponent(idBeside(projectId, newId()))}`, { method: 'POST', body: read.data });
  return chatId;
}
