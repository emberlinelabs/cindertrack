import type { ReactNode } from 'react';
import { CreditsSchema, type Credits } from '../../protocol/credits.ts';
import { addressOf } from '../frame/place.ts';
import { useAnswer } from '../live/answers.ts';
import { wayBeside } from '../live/machines.ts';
import { creditsAt, moneyOf } from '../stats/numbers.ts';
import { t } from '../words/words.ts';
import './credits-word.css';

/** Null: this chat goes by the plan. */
export function useCreditsOf(chatId: string | null, adapter: string): (Credits & { waits: boolean }) | null {
  const { value } = useAnswer(CreditsSchema, chatId === null || !adapter ? null : wayBeside(chatId, creditsAt(adapter)));
  const its = value?.chats.find(({ id }) => id === chatId);
  return value && its ? { ...value, waits: its.waits } : null;
}

/** In the place of the plan's meters: who pays now, and how much of the bound is gone. `isLine`: over the controls, where there is no room among them. */
export function CreditsWord({ credits: { agent, spent, bound }, isLine }: { credits: Credits; isLine?: true }): ReactNode {
  return (
    <a className="credits-word" data-line={isLine} href={addressOf({ view: 'settings', page: `agent-${agent}` })}>{t('box.credits', { spent: moneyOf(spent), most: moneyOf(bound.most) })}</a>
  );
}
