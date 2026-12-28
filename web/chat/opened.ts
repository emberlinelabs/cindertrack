import type { Item, ItemOf } from '../../protocol/items.ts';
import { ShowSchema, type Show } from '../../protocol/screen.ts';
import { LookSchema, type Look } from '../../protocol/services.ts';
import { t } from '../words/words.ts';
import { leadsTo, nameOf } from './links.ts';
import { ownTool } from './own-tools.ts';

export interface Opened extends Show { view: Exclude<Show['view'], 'surface'>; name: string }

/** As the core names a terminal to its agent (`core/shells/for-agents.ts`). */
const itsTerminal = /[Tt]erminal "([^\n]*?)" \(([a-z0-9]{12})\)/;

/** The page beside the chat that this act opened: one can go there also when nothing came up by itself. Null: none; a screen of the agent has a line of its own. */
export function openedBy({ body: { act, state, output } }: ItemOf<'act'>): Opened | null {
  if (act.kind !== 'other' || state !== 'ok') return null;
  const tool = ownTool('other', act.name);
  const input = (typeof act.input === 'object' && act.input !== null ? act.input : {}) as Record<string, unknown>;
  if (tool === 'terminal_run') {
    const [, name, path] = output?.text?.match(itsTerminal) ?? [];
    return path ? { view: 'terminal', path, name: name || t('frame.terminal') } : null;
  }
  if (tool === 'page_open') return { view: 'browser', name: (typeof input.address === 'string' && leadsTo(input.address)?.host) || t('frame.browser') };
  if (tool !== 'screen_show' || input.close === true) return null;
  const { data } = ShowSchema.safeParse({ view: input.page, path: input.path });
  if (!data || data.view === 'surface') return null;
  return { ...data, view: data.view, name: data.view === 'files' && data.path ? nameOf(data.path).replace(/:\d+(?::\d+)?$/, '') : data.view === 'goals' ? t('frame.goalsOfChat') : t(`frame.${data.view}`) };
}

/** The look an agent proposes with this act. Null: it proposes none. */
export function lookOf(item: Item): Look | null {
  if (item.kind !== 'act' || item.body.state !== 'ok' || item.body.act.kind !== 'other' || ownTool('other', item.body.act.name) !== 'screen_propose') return null;
  const { data } = LookSchema.safeParse((item.body.act.input as { look?: unknown } | null)?.look);
  return data && Object.keys(data).length > 0 ? data : null;
}

/** Opened for the person to see: that way has a line of its own, which does not fold with the work. */
export const isPutForward = (item: Item): boolean =>
  item.kind === 'act' && item.body.act.kind === 'other' && (ownTool('other', item.body.act.name) === 'screen_show' || (item.body.act.input as { show?: unknown } | null)?.show === true) && openedBy(item) !== null;
