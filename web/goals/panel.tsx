import { useState } from 'react';
import { z } from 'zod';
import { LevelSchema, type GoalLine } from '../../protocol/goals.ts';
import { askersByGoal } from '../crew/state.ts';
import { addressOf, usePlace } from '../frame/place.ts';
import { useAsked } from '../live/use-asked.ts';
import { useChat, useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { moneyOf } from '../stats/numbers.ts';
import { facts, share, t } from '../words/words.ts';
import { goalsOfChat, type Group } from './facts.ts';
import { GoalRow } from './goal-line.tsx';
import { LandAll, pressable } from './land-all.tsx';
import { GoalBody } from './goal-page.tsx';
import { LandBar } from './land-bar.tsx';
import './panel.css';
import '../layouts/goals.css';

const SpentSchema = z.object({ level: LevelSchema, used: z.number().nullable(), cap: z.number().nullable(), paid: z.number().nullable().optional() });

function Spent({ chatId, stamp }: { chatId: string; stamp: string }) {
  const { value } = useAsked(SpentSchema, `/api/chats/${encodeURIComponent(chatId)}/goals`, stamp);
  if (!value) return null;
  const { level, used, cap, paid } = value;
  return (
    <>
      <a href={addressOf({ view: 'settings', page: 'work' })}>{t('goal.level', { level: t(`settings.levels.${level}`) })}</a>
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
  const groups = goalsOfChat(goals, chatId, askers);
  if (groups.length === 0) return null;
  const openId = place.view === 'goal' ? place.goalId : null;
  const count = groups.reduce((sum, group) => sum + group.goals.length, 0);
  // One act of a view is the one that is due: an open goal's landing or a permission comes before the answer to a goal.
  const firstAsked = openId === null && chat?.state !== 'asking' ? groups[0]!.goals[0]!.id : null;
  const row = (goal: GoalLine) => (
    <GoalRow key={goal.id} goal={goal} asker={askers.get(goal.id)} leads={goal.id === firstAsked} isOpen={goal.id === openId}>
      {goal.id === openId ? <><GoalBody goalId={goal.id} inList /><LandBar goalId={goal.id} /></> : undefined}
    </GoalRow>
  );
  return (
    <section className="chat-goals" aria-label={t('goal.ofChat')}>
      <header>
        <h2>{t('goal.count', { count })}</h2>
        <Spent chatId={chatId} stamp={groups.flatMap((group) => group.goals.map(({ used }) => used)).join()} />
      </header>
      {groups.map((group) => (
        group.name === 'done' ? <Done key="done" group={group} row={row} openId={openId} /> : <Open key={group.name} group={group} row={row} />
      ))}
    </section>
  );
}

type RowOf = (goal: GoalLine) => React.ReactNode;

function Rows({ goals, row }: { goals: GoalLine[]; row: RowOf }) {
  const [most, setMost] = useState(atFirst);
  return (
    <>
      <ul>{goals.slice(0, most).map(row)}</ul>
      {goals.length > most && <Button kind="bare" label={t('goal.more', { count: goals.length - most })} onPress={() => setMost(most + 200)} />}
    </>
  );
}

function Open({ group: { name, goals }, row }: { group: Group; row: RowOf }) {
  return (
    <section className="goal-group" data-group={name}>
      <h3>{t(`goal.groups.${name}`)} <span>{goals.length}</span>{name === 'ready' && goals.some(({ used }) => used !== null) && <span className="goal-unit">{t('goal.ofWeek')}</span>}</h3>
      {name === 'ready' && pressable(goals).length > 1 && <p className="goal-all"><LandAll goals={goals} /></p>}
      <Rows goals={goals} row={row} />
    </section>
  );
}

/** What is done stands in one line until somebody wants to see it. */
function Done({ group: { goals }, row, openId }: { group: Group; row: RowOf; openId: string | null }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <details className="goal-group" data-group="done" open={isOpen || goals.some(({ id }) => id === openId)} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <span className="goal-state" aria-hidden>{t('goal.groups.done')}</span>
        <h3>{t('goal.groups.done')} <span>{goals.length}</span></h3>
        <span className="goal-done-count">{t('goal.count', { count: goals.length })}</span>
        <span className="goal-done-names">{facts(...goals.slice(0, 12).map(({ title }) => title))}</span>
      </summary>
      <Rows goals={goals} row={row} />
    </details>
  );
}
