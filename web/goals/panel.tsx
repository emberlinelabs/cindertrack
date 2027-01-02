import { useState } from 'react';
import { z } from 'zod';
import { LevelSchema, type GoalLine } from '../../protocol/goals.ts';
import { askersByGoal } from '../crew/state.ts';
import { layWorkflowOf, useLaidFor } from '../frame/laid-for.ts';
import { addressOf, usePlace } from '../frame/place.ts';
import { useHasWorkflow } from '../live/machines.ts';
import { useAsked } from '../live/use-asked.ts';
import { useChat, useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { moneyOf } from '../stats/numbers.ts';
import { facts, share, t } from '../words/words.ts';
import { goalsOfChat, sizeOf, type Group } from './facts.ts';
import { GoalRow } from './goal-line.tsx';
import { LandAll, pressable } from './land-all.tsx';
import { GoalBody } from './goal-page.tsx';
import { LandBar } from './land-bar.tsx';
import { OwnGoalRow } from './own-goal.tsx';
import './panel.css';
import '../layouts/goals.css';

const SpentSchema = z.object({ level: LevelSchema, workflow: z.string().optional(), used: z.number().nullable(), cap: z.number().nullable(), paid: z.number().nullable().optional() });

function Spent({ chatId, stamp }: { chatId: string; stamp: string }) {
  const { value } = useAsked(SpentSchema, `/api/chats/${encodeURIComponent(chatId)}/goals`, `${stamp} ${useLaidFor() === chatId}`);
  const isOwn = useHasWorkflow(chatId);
  if (!value) return null;
  const { level, workflow, used, cap, paid } = value;
  const how = t('goal.level', { level: workflow ?? t(`settings.levels.${level}`) });
  return (
    <>
      {isOwn ? <button type="button" /* Safari gives a pressed button no focus, and the dialog could not give it back. */ onClick={(event) => { event.currentTarget.focus(); layWorkflowOf(chatId); }}>{how}</button> : <a href={addressOf({ view: 'settings', page: 'work' })}>{how}</a>}
      {used !== null && <span>{cap === null ? t('goal.share', { share: share(used) }) : t('goal.stopsAt', { share: share(used), cap: share(cap) })}</span>}
      {paid != null && <span>{t('goal.paid', { price: moneyOf(paid) })}</span>}
    </>
  );
}

const atFirst = 50;

/** The goals of a chat. A chat without any shows nothing: none are missing there. */
export function ChatGoals({ chatId }: { chatId: string }) {
  const { goals, chats } = useLists();
  const askers = askersByGoal(chats);
  const chat = useChat(chatId);
  const place = usePlace();
  const groups = goalsOfChat(goals, chatId, askers, chat?.ownGoal);
  if (groups.length === 0) return null;
  const openId = place.view === 'goal' ? place.goalId : null;
  const count = groups.reduce((sum, group) => sum + sizeOf(group), 0);
  // One act of a view is the one that is due: an open goal's landing or a permission comes before the answer to a goal.
  const firstAsked = openId === null && chat?.state !== 'asking' ? groups[0]!.goals[0]?.id : null;
  const row = (goal: GoalLine) => (
    <GoalRow key={goal.id} goal={goal} asker={askers.get(goal.id)} leads={goal.id === firstAsked} isOpen={goal.id === openId}>
      {goal.id === openId ? <><GoalBody goalId={goal.id} inList /><LandBar goalId={goal.id} /></> : undefined}
    </GoalRow>
  );
  const own = chat && <OwnGoalRow chat={chat} />;
  return (
    <section className="chat-goals" aria-label={t('goal.ofChat')}>
      <header>
        <h2>{t('goal.count', { count })}</h2>
        {/* The level and the week are about what the app checks and counts. */}
        {groups.some(({ goals }) => goals.length > 0) && <Spent chatId={chatId} stamp={groups.flatMap((group) => group.goals.map(({ used, changedAt }) => `${used} ${changedAt}`)).join()} />}
      </header>
      {groups.map((group) => (
        group.name === 'done' ? <Done key="done" group={group} row={row} own={own} openId={openId} /> : <Open key={group.name} group={group} row={row} own={own} />
      ))}
    </section>
  );
}

type RowOf = (goal: GoalLine) => React.ReactNode;

function Rows({ goals, row, own }: { goals: GoalLine[]; row: RowOf; own: React.ReactNode }) {
  const [most, setMost] = useState(atFirst);
  return (
    <>
      <ul>{own}{goals.slice(0, most).map(row)}</ul>
      {goals.length > most && <Button kind="bare" label={t('goal.more', { count: goals.length - most })} onPress={() => setMost(most + 200)} />}
    </>
  );
}

/** `own`: the row of the agent's own goal, for the group it stands in. */
function Open({ group, row, own }: { group: Group; row: RowOf; own: React.ReactNode }) {
  const { name, goals } = group;
  return (
    <section className="goal-group" data-group={name}>
      <h3>{t(`goal.groups.${name}`)} <span>{sizeOf(group)}</span>{name === 'ready' && goals.some(({ used }) => used !== null) && <span className="goal-unit">{t('goal.ofWeek')}</span>}</h3>
      {name === 'ready' && pressable(goals).length > 1 && <p className="goal-all"><LandAll goals={goals} /></p>}
      <Rows goals={goals} row={row} own={group.own && own} />
    </section>
  );
}

/** What is done stands in one line until somebody wants to see it. */
function Done({ group, row, own, openId }: { group: Group; row: RowOf; own: React.ReactNode; openId: string | null }) {
  const { goals } = group;
  const [isOpen, setOpen] = useState(false);
  return (
    <details className="goal-group" data-group="done" open={isOpen || goals.some(({ id }) => id === openId)} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <span className="goal-state" aria-hidden>{t('goal.groups.done')}</span>
        <h3>{t('goal.groups.done')} <span>{sizeOf(group)}</span></h3>
        <span className="goal-done-count">{t('goal.count', { count: sizeOf(group) })}</span>
        <span className="goal-done-names">{facts(group.own?.text, ...goals.slice(0, 12).map(({ title }) => title))}</span>
      </summary>
      <Rows goals={goals} row={row} own={group.own && own} />
    </details>
  );
}
