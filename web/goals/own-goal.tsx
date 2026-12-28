import type { ReactNode } from 'react';
import type { ChatLine, OwnGoal } from '../../protocol/wire.ts';
import { isAtWork } from '../crew/state.ts';
import { Fuse } from '../parts/fuse.tsx';
import { Logo } from '../parts/logo.tsx';
import { Mark } from '../parts/mark.tsx';
import { Tip } from '../parts/tip.tsx';
import { facts, short, t } from '../words/words.ts';
import { groupOfOwn } from './facts.ts';
import { useNames } from './names.ts';
import './goal-line.css';

/** Somebody works on the goal its agent keeps by itself: such a goal stays also where Stop was pressed or a turn is over. */
export const isAtOwn = (chat: ChatLine): boolean => chat.ownGoal?.stands === 'at-work' && (isAtWork(chat) || chat.state === 'asking');

function standing(chat: ChatLine, { stands }: OwnGoal, agent: string): string | null {
  switch (stands) {
    case 'at-work': return isAtOwn(chat) ? null : t('goal.own.rests');
    case 'paused': return t('goal.own.paused');
    case 'stuck': return t('goal.own.stuck');
    // The core ran nothing of it, so nothing is called proven.
    case 'reached': return t('goal.own.notProven', { agent });
    case 'unknown': return null;
  }
}

/** What stands behind its words: whose it is, how it stands, and the reason its agent gave. */
export function OwnFacts({ chat }: { chat: ChatLine }): ReactNode {
  const agent = useNames()({ adapter: chat.adapter, model: null });
  const own = chat.ownGoal;
  if (!own) return null;
  const { used, cap, reason } = own;
  const said = facts(t('goal.own.by', { agent }), standing(chat, own, agent), used !== undefined && cap !== undefined && t('goal.own.tokens', { used: short(used), cap: short(cap) }));
  return <span className="own-facts">{said}{reason && <>{t('state.comma')}<bdi>{reason}</bdi></>}</span>;
}

export function OwnMark({ chat }: { chat: ChatLine }): ReactNode {
  if (isAtOwn(chat)) return <Mark state="working" label={t('goal.groups.working')} />;
  return chat.ownGoal?.stands === 'reached' ? <Mark state="done" label={t('goal.groups.done')} /> : <Mark state="queued" />;
}

/** A goal an agent keeps by itself (`/goal`), in the list of its chat. It has no page, so there is nothing to open. */
export function OwnGoalRow({ chat }: { chat: ChatLine }): ReactNode {
  const own = chat.ownGoal;
  if (!own) return null;
  const group = groupOfOwn(own);
  const works = isAtOwn(chat);
  return (
    <li className="goal-row" data-own data-state={group === 'done' ? 'done' : works ? 'working' : undefined}>
      <div className="goal-row-line">
        <span className="goal-state" aria-hidden>{t(`goal.groups.${group}`)}</span>
        <OwnMark chat={chat} />
        <Tip text={own.text}><bdi className="goal-title">{own.text}</bdi></Tip>
        <Tip text={own.reason ?? ''}><span className="goal-facts"><Logo of={chat.adapter} /><OwnFacts chat={chat} /></span></Tip>
      </div>
      {works && <Fuse working />}
    </li>
  );
}
