import { useEffect, useState } from 'react';
import { GoalSchema, type Goal, type GoalLine } from '../../protocol/goals.ts';
import { orderOf } from '../../protocol/landing-order.ts';
import { act } from '../live/act.ts';
import { ask } from '../live/ask.ts';
import { useLineState } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Over } from '../parts/over.tsx';
import { Switch } from '../parts/switch.tsx';
import { t } from '../words/words.ts';
import { useCommitter } from './committer.tsx';
import './land-all.css';

/** Those of one project that nobody has pressed yet. */
export const pressable = (goals: GoalLine[]): GoalLine[] => goals.filter(({ state, waitsToLand, commitsFirst }) => state === 'ready' && waitsToLand === undefined && !commitsFirst);

/** Several ready goals of one project, landed with one press. `project`: its name, where goals of others stand beside them. */
export function LandAll({ goals, project }: { goals: GoalLine[]; project?: string }) {
  const { is } = useLineState();
  const ready = pressable(goals);
  if (ready.length < 2) return null;
  const count = ready.length;
  const name = project === undefined ? t('goal.landAll', { count }) : t('goal.landAllIn', { count, project });
  return (
    <Over button={<Button label={name} off={is !== 'on'} />} kind="dialog" name={name} focus="by-key">
      {(close) => <Several goals={ready} close={close} />}
    </Over>
  );
}

function Several({ goals, close }: { goals: GoalLine[]; close: () => void }) {
  const [pages, setPages] = useState<Goal[] | null>(null);
  const [out, setOut] = useState<ReadonlySet<string>>(new Set());
  const [wrong, setWrong] = useState('');
  /** Why they could not be read the last time; gone as soon as they are. */
  const [unread, setUnread] = useState('');
  const [isSending, setSending] = useState(false);
  // Read again when one of them changed: a press is for what stands here.
  const stamp = goals.map(({ id, changedAt, state }) => `${id} ${changedAt} ${state}`).join();
  useEffect(() => {
    let isMeant = true;
    Promise.all(goals.map(({ id }) => ask(GoalSchema, `/api/goals/${encodeURIComponent(id)}`))).then((all) => { if (isMeant) { setPages(all); setUnread(''); } }, (error: Error) => isMeant && setUnread(error.message));
    return () => void (isMeant = false);
  }, [stamp]);
  if (!pages) return <div className="land-all" aria-busy={!unread}><p role={unread ? 'alert' : 'status'}>{unread || t('goal.loading')}</p></div>;

  const byId = new Map(pages.map((page) => [page.id, page]));
  const order = orderOf(pages.map(({ id, changedAt, files }) => ({ id, readyAt: changedAt, files: files.map(({ path }) => path) }))).map((id) => byId.get(id)!);
  const chosen = order.filter(({ id, lands }) => lands && !out.has(id)).map(({ id, lands }) => ({ goalId: id, seen: lands!.seen }));
  const land = async () => {
    if (isSending) return;
    setSending(true);
    setWrong('');
    const [first] = chosen;
    await act(chosen.length === 1 ? { type: 'goal-land', ...first! } : { type: 'goals-land', goals: chosen }).then(close, (error: Error) => setWrong(error.message));
    setSending(false);
  };
  return (
    <div className="land-all">
      <p>{t('goal.landAllHow')}</p>
      <ol>
        {order.map((goal) => <li key={goal.id}><One goal={goal} isOut={out.has(goal.id)} onChange={(on) => setOut(new Set(on ? [...out].filter((one) => one !== goal.id) : [...out, goal.id]))} /></li>)}
      </ol>
      {(wrong || unread) && <p role="alert">{wrong || unread}</p>}
      <Button label={t('goal.landThese', { count: chosen.length })} off={chosen.length === 0} busy={isSending && t('goal.landing')} onPress={land} />
    </div>
  );
}

/** One of them, with who commits it and what comes after. */
function One({ goal, isOut, onChange }: { goal: Goal; isOut: boolean; onChange(on: boolean): void }) {
  const { title, lands } = goal;
  const committer = useCommitter(goal, lands);
  return <Switch label={title} hint={lands?.nothing ?? committer?.says ?? lands?.text} on={lands !== null && !isOut} off={lands ? undefined : t('goal.cannotLand')} onChange={onChange} />;
}
