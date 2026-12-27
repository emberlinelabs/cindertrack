import { useState, type ReactNode } from 'react';

import { isKept } from '../../protocol/events.ts';
import type { ItemOf } from '../../protocol/items.ts';
import { visible } from '../../protocol/visible.ts';
import { act } from '../live/act.ts';
import { useChat } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import { useAgents } from './asked.ts';
import './undo-rule.css';

/** The choice of an answer that holds from then on; undefined for any other answer. */
export function lastingOf({ ask, answer }: ItemOf<'ask'>['body']) {
  const choice = ask.kind === 'permission' && answer?.kind === 'choice' ? ask.choices.find(({ id }) => id === answer.choiceId) : undefined;
  return choice && choice.lasts !== 'once' ? { ...choice, lasts: choice.lasts } : undefined;
}

/** Under an answer that holds from then on: what it allowed, for how long, and the way back. */
export function LastingAnswer({ chatId, body }: { chatId: string; body: ItemOf<'ask'>['body'] }): ReactNode {
  const chat = useChat(chatId);
  const agent = useAgents(chat?.projectId ?? '')?.agents.find(({ id }) => id === chat?.adapter);
  const [trouble, setTrouble] = useState<string | null>(null);
  const choice = lastingOf(body);
  // One for a turn was over with it.
  if (!choice || choice.lasts === 'turn') return null;
  const canUndo = !body.undone && (choice.lasts === 'chat' || isKept(choice.id) || agent?.forgetsRules === true);
  return (
    <div className="lasting-answer">
      {choice.rule && <code dir="ltr">{visible(choice.rule)}</code>}
      <small>{body.undone ? t('ask.ruleUndone') : t(`ask.lasts.${choice.lasts}`)}</small>
      {canUndo && (
        <Button
          kind="bare" label={t('ask.undoRule')}
          onPress={async () => {
            setTrouble(null);
            await act({ type: 'rule-undo', chatId, askId: body.askId }).catch((error: Error) => setTrouble(t('box.notDone', { reason: error.message })));
          }}
        />
      )}
      {trouble && <small role="alert">{trouble}</small>}
    </div>
  );
}
