import { Target, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { z } from 'zod';

import { LevelSchema } from '../../protocol/goals.ts';
import { SettingsSchema } from '../../protocol/services.ts';
import { useAnswer } from '../live/answers.ts';
import { useAsked } from '../live/use-asked.ts';
import { Tip } from '../parts/tip.tsx';
import { t } from '../words/words.ts';
import { useLevel, writeDraft } from './draft.ts';
import './as-goal.css';

const OfChatSchema = z.object({ level: LevelSchema });

/** Over the words that become a goal: that they do, what it takes until it is done, and the way back. `chatId` null: a chat that has not begun. */
export function AsGoal({ name, chatId, projectId, onBack }: { /** Of the draft. */ name: string; chatId: string | null; projectId: string; /** The caret goes back into the box. */ onBack(): void }): ReactNode {
  const chosen = useLevel(name);
  const ofProject = useAnswer(SettingsSchema, chatId ? null : `/api/settings?project=${encodeURIComponent(projectId)}`).value?.values.level;
  const ofChat = useAsked(OfChatSchema, chatId && `/api/chats/${encodeURIComponent(chatId)}/goals`).value?.level;
  const level = chatId ? ofChat : (chosen ?? ofProject);
  const leave = () => {
    writeDraft(name, (one) => ({ ...one, goal: undefined }));
    onBack();
  };
  return (
    <div className="blocked as-goal">
      <Tip text={t('box.remove', { name: t('goal.one') })}>
        <button type="button" className="button" data-kind="plain" aria-label={t('box.remove', { name: t('goal.one') })} onClick={leave}><Target /><span>{t('goal.one')}</span><X className="small" /></button>
      </Tip>
      <p role="status">{level && (level === 'plain' ? t('box.goalLevel', { level: t('frame.levels.saver') }) : t('goal.level', { level: t(`frame.levels.${level}`) }))}</p>
    </div>
  );
}
