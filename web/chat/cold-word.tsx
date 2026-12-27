import type { ReactNode } from 'react';
import type { Agent } from '../../protocol/services.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { go } from '../frame/place.ts';
import { useClock } from '../list/clock.ts';
import { act } from '../live/act.ts';
import { Button } from '../parts/button.tsx';
import { short, t } from '../words/words.ts';
import { useFoldFrom } from './asked.ts';
import './cold-word.css';

/** shortcut: what is left of a chat that was folded, by experience with Claude (its order, the tools and a summary); ask the agent once one of them tells it beforehand. */
const left = 30_000;

/** Somebody writes into a long chat whose cache is known to have gone cold. Never by itself: what they are about to ask may hang on a detail. */
/** After a merge that took the folder of the chat along: its agent begins anew there, and a new chat may be the better one. */
export function LeftWord({ chat }: { chat: ChatLine }): ReactNode {
  if (!chat.leftFolder || chat.state !== 'resting' || chat.queue.length > 0) return null;
  return (
    <div className="cold-word">
      <p>{t('goal.forgot')}</p>
      <Button label={t('chat.new')} onPress={() => go({ view: 'new', projectId: chat.projectId })} />
    </div>
  );
}

export function ColdWord({ chat, agent, onFirst }: { chat: ChatLine; agent: Agent | undefined; onFirst(): Promise<void> }): ReactNode {
  const from = useFoldFrom();
  const isCold = useClock((now) => chat.warmUntil !== null && chat.warmUntil <= now);
  const used = chat.context?.used ?? 0;
  if (!isCold || used <= from || chat.state !== 'resting' || chat.queue.length > 0 || !agent?.abilities.fold) return null;
  return (
    <div className="cold-word">
      <p>{t('early.cold', { tokens: short(used - left) })}</p>
      <Button label={t('early.first')} onPress={() => act({ type: 'fold', chatId: chat.id }).then(onFirst)} />
    </div>
  );
}
