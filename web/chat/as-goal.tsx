import { RotateCcw, Target, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { z } from 'zod';

import { LevelSchema } from '../../protocol/goals.ts';
import { AgentsSchema, SettingsSchema } from '../../protocol/services.ts';
import { StepAgentSchema } from '../../protocol/workflows.ts';
import { useAnswer } from '../live/answers.ts';
import { useAsked } from '../live/use-asked.ts';
import { useGoal } from '../live/use-store.ts';
import { Tip } from '../parts/tip.tsx';
import { facts, t } from '../words/words.ts';
import { useLevel, useWorkflow, writeDraft, type Draft } from './draft.ts';
import { effortWord, nameOfChosen } from './models.ts';
import './as-goal.css';

const OfChatSchema = z.object({ level: LevelSchema, workflow: z.string().optional(), agent: StepAgentSchema.optional() });

/** Over the words that become a goal, or begin the next round of one that is done (`again`): that they do, what it takes until it is done, and the way back. `chatId` null: a chat that has not begun. */
export function AsGoal({ name, chatId, projectId, again, onBack }: { /** Of the draft. */ name: string; chatId: string | null; projectId: string; again?: Draft['again']; /** The caret goes back into the box. */ onBack(): void }): ReactNode {
  const chosen = useLevel(name);
  const chosenFlow = useWorkflow(name);
  const ofProject = useAnswer(SettingsSchema, chatId ? null : `/api/settings?project=${encodeURIComponent(projectId)}`).value?.values;
  const ofChat = useAsked(OfChatSchema, chatId && `/api/chats/${encodeURIComponent(chatId)}/goals`).value;
  const level = chatId ? ofChat?.level : (chosen ?? ofProject?.level);
  const its = chatId ? null : typeof chosenFlow === 'object' ? chosenFlow : chosenFlow ? ofProject?.workflows.find(({ id }) => id === chosenFlow) : chosen ? undefined : ofProject?.workflow;
  const [flow, agent] = chatId ? [ofChat?.workflow, ofChat?.agent] : [its?.name, its?.agent];
  const agents = useAnswer(AgentsSchema, agent && !again ? '/api/agents' : null).value?.agents;
  // What was chosen in the box gives way to it, so it is said before the words go.
  const works = agent && agents && !again && [agents.find(({ id }) => id === agent.adapter)?.label ?? agent.adapter, agent.model !== null && nameOfChosen(agent, agents), agent.effort !== null && effortWord(agent.effort)];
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
      <p role="status">{facts(flow ? t('goal.level', { level: flow }) : level && (level === 'plain' ? t('box.goalLevel', { level: t('frame.levels.saver') }) : t('goal.level', { level: t(`frame.levels.${level}`) })), works && t('goal.worksWith', { agent: facts(...works) }), again && t('goal.round', { round: again.round + 1 }))}</p>
    </div>
  );
}
