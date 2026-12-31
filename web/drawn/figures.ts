import type { Doing } from '../../protocol/events.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { asksParent, markOf } from '../crew/state.ts';

/** One subagent as a picture knows it. */
export interface Figure {
  /** Its line in the list has it as `data-figure`. */
  key: string;
  /** The key of the subagent that called it; null: the agent of the chat did. */
  of: string | null;
  /** The id of its adapter, for its mark. */
  agent: string;
  /** `asks`: the agent it works for, `waits`: the person. */
  is: 'queued' | 'working' | 'asks' | 'waits' | 'done' | 'stopped' | 'failed';
  /** What it is at; null: it thinks. */
  doing: Pick<Doing, 'kind' | 'text'> | null;
  /** It writes its answer. */
  writes: boolean;
  /** Since when it is there; null: not known. */
  since: number | null;
}

export type Kind = 'think' | 'write' | Doing['kind'];
export const kindOf = ({ doing, writes }: Pick<Figure, 'doing' | 'writes'>): Kind => doing?.kind ?? (writes ? 'write' : 'think');
/** Another text as soon as it is at something else. */
export const actOf = (figure: Figure): string => `${kindOf(figure)} ${figure.doing?.text ?? ''}`;
export const isOver = ({ is }: Pick<Figure, 'is'>): boolean => is === 'done' || is === 'stopped' || is === 'failed';
export const isHeld = ({ is }: Pick<Figure, 'is'>): boolean => is === 'asks' || is === 'waits';

/** A subagent that has a chat. `of`: the key of whoever called it, where that is drawn too. */
export function figureOf(chat: ChatLine, of: string | null = null): Figure {
  const mark = markOf(chat);
  const is = { asks: 'waits', queued: 'queued', working: asksParent(chat) ? 'asks' : 'working', unchecked: 'stopped', failed: 'failed' } as const;
  return { key: chat.id, of, agent: chat.adapter, is: mark in is ? is[mark as keyof typeof is] : 'done', doing: chat.doing, writes: chat.writing === true, since: chat.helper?.beganAt ?? null };
}
