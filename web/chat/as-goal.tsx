import { RotateCcw, Target, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { z } from 'zod';

import { LevelSchema } from '../../protocol/goals.ts';
import { SettingsSchema } from '../../protocol/services.ts';
import { useAnswer } from '../live/answers.ts';
import { useAsked } from '../live/use-asked.ts';
import { useGoal } from '../live/use-store.ts';
import { Tip } from '../parts/tip.tsx';
import { facts, t } from '../words/words.ts';
import { useLevel, writeDraft, type Draft } from './draft.ts';
import './as-goal.css';

const OfChatSchema = z.object({ level: LevelSchema });

/** Over the words that become a goal, or begin the next round of one that is done (`again`): that they do, what it takes until it is done, and the way back. `chatId` null: a chat that has not begun. */
export function AsGoal({ name, chatId, projectId, again, onBack }: { /** Of the draft. */ name: string; chatId: string | null; projectId: string; again?: Draft['again']; /** The caret goes back into the box. */ onBack(): void }): ReactNode {
  const chosen = useLevel(name);
  const ofProject = useAnswer(SettingsSchema, chatId ? null : `/api/settings?project=${encodeURIComponent(projectId)}`).value?.values.level;
  const ofChat = useAsked(OfChatSchema, chatId && `/api/chats/${encodeURIComponent(chatId)}/goals`).value?.level;
  const level = chatId ? ofChat : (chosen ?? ofProject);
  const reopened = useGoal(again?.goalId ?? '');
  const title = reopened?.title ?? t('goal.one');
  const leave = () => {
    writeDraft(name, (one) => ({ ...one, goal: undefined, again: undefined }));
    onBack();
  };
  return (
    <div className="blocked as-goal">
      <Tip text={t('box.remove', { name: title })}>
        <button type="button" className="button" data-kind="plain" aria-label={t('box.remove', { name: title })} onClick={leave}>{again ? <RotateCcw /> : <Target />}<span><bdi>{title}</bdi></span><X className="small" /></button>
      </Tip>
      <p role="status">{facts(level && (level === 'plain' ? t('box.goalLevel', { level: t('frame.levels.saver') }) : t('goal.level', { level: t(`frame.levels.${level}`) })), again && t('goal.round', { round: again.round + 1 }))}</p>
    </div>
  );
}
