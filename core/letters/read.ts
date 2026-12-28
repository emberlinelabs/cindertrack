import type { Act } from '../../protocol/events.ts';
import type { Item } from '../../protocol/items.ts';
import type { ChatLine } from '../../protocol/wire.ts';

/** So many signs of a chat at once, the latest of it, and of one message. */
const most = { page: 24_000, message: 6000, act: 200 };

const cut = (text: string, signs: number) => (text.length > signs ? `${text.slice(0, signs)} […]` : text);
/** As an agent reads times everywhere else here: those of the computer. */
export const timeOf = (at: number): string => new Date(at).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' });

export function aboutOf(act: Act): string {
  switch (act.kind) {
    case 'run': return act.command;
    case 'read': return act.path;
    case 'change': return act.files.map(({ path }) => path).join(', ');
    case 'search': return act.query;
    case 'fetch': return act.address;
    case 'helper': return act.title;
    case 'plan': return act.steps.map(({ text }) => text).join('; ');
    case 'other': return act.name;
  }
}

/** Null: a row that says nothing to somebody else. */
function lineOf(item: Item): string | null {
  switch (item.kind) {
    case 'words': {
      const { who, from, text, files } = item.body;
      const names = files.length > 0 ? ` (with ${files.map(({ name }) => name).join(', ')})` : '';
      return item.parent || (!text && !names) ? null : `[${who === 'agent' ? 'agent' : from === 'app' ? 'CinderTrack' : 'person'}, ${timeOf(item.at)}]${names}\n${cut(text, most.message)}`;
    }
    case 'act': {
      const { act, state } = item.body;
      return item.parent ? null : `[${act.kind}${state === 'ok' ? '' : `, ${state}`}] ${cut(aboutOf(act).replace(/\s+/g, ' '), most.act)}`;
    }
    case 'ask': {
      const { ask, state } = item.body;
      return `[asks, ${state}] ${cut(ask.kind === 'question' ? ask.questions.map(({ text }) => text).join('; ') : ask.kind === 'permission' ? 'for a permission' : ask.text, most.act)}`;
    }
    case 'turn':
      return item.body.how === 'running' || item.body.how === 'done' ? null : `[turn ${item.body.how}]${item.body.error ? ` ${cut(item.body.error.text, most.act)}` : ''}`;
    default:
      return null;
  }
}

/** The end of these rows as an agent reads them, and the place before which the next page ends; null: they are all there. */
export function pageOf(items: Item[], more: boolean): { text: string; before: number | null } {
  const lines: string[] = [];
  let signs = 0;
  for (const item of items.toReversed()) {
    const line = lineOf(item);
    if (line === null) continue;
    if (lines.length > 0 && signs + line.length > most.page) return { text: lines.toReversed().join('\n\n'), before: items[items.indexOf(item) + 1]!.firstSeq };
    signs += line.length;
    lines.push(line);
  }
  return { text: lines.toReversed().join('\n\n'), before: more ? items[0]!.firstSeq : null };
}

/** What the agent said last, as far as somebody else has use for it. */
export function lastWords(items: Item[]): string | null {
  const last = items.findLast((item) => item.kind === 'words' && item.body.who === 'agent' && !item.parent && item.body.text.trim() !== '');
  return last?.kind === 'words' ? cut(last.body.text, most.page) : null;
}

/** How a chat stands, for one line of a list. */
export function standOf(chat: Pick<ChatLine, 'state' | 'background' | 'archivedAt' | 'sleepsUntil' | 'note'> & { queueHeld: boolean }): string {
  if (chat.archivedAt !== null) return 'put away';
  if (chat.state === 'asking') return 'asks the person something';
  if (chat.state === 'working') return 'works';
  if (chat.background.length > 0) return 'has work in the background';
  if (chat.sleepsUntil !== null) return `sleeps until ${timeOf(chat.sleepsUntil)}`;
  return `rests${chat.note ? `, says "${chat.note}"` : ''}`;
}
