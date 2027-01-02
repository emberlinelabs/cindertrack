import { ArrowLeft } from 'lucide-react';
import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { StatsSchema, ZoneWishSchema } from '../../protocol/stats.ts';
import { useKept } from '../frame/kept.ts';
import { addressOf } from '../frame/place.ts';
import { useClock } from '../list/clock.ts';
import { fillOf, isNearEnd, type AgentPlan } from '../list/plans.ts';
import { ProjectPicker } from '../list/project-picker.tsx';
import { ask } from '../live/ask.ts';
import { useAsked } from '../live/use-asked.ts';
import { useLists } from '../live/use-store.ts';
import { ReadSoFar } from '../outside/read-so-far.tsx';
import { Button } from '../parts/button.tsx';
import { Logo } from '../parts/logo.tsx';
import { Notice } from '../parts/notice.tsx';
import { ProjectMark } from '../parts/project-mark.tsx';
import { facts, share, t, withMore } from '../words/words.ts';
import { Board } from './board/board.tsx';
import { resetOf } from './fresh-plan.ts';
import { PeriodChoice, useWish } from './period-choice.tsx';
import { agoOf, nameOf, periodOf, type Wish } from './periods.ts';
import { useSame } from './use-same.ts';

const minute = 60_000;

/** What the work of all agents uses. */
export function Everything({ agents }: { agents: AgentPlan[] }) {
  const [wish, setWish] = useWish('stats wish', { unit: 'week', back: 0 });
  /** What was looked at before one of its days was opened. */
  const [before, setBefore] = useKept<Wish | null>('stats before', null);
  const [projectId, setProject] = useKept<string | null>('stats project', null);
  const [typed, setTyped] = useState('');
  const find = useDeferredValue(typed.trim());
  const { projects } = useLists();
  // One that was taken off the list meanwhile filters nothing.
  const project = projects.find(({ id }) => id === projectId) ?? null;
  const now = useClock((at) => Math.floor(at / minute)) * minute;
  const resetsAt = resetOf(agents);
  const period = periodOf(wish, now, resetsAt);
  const query = { from: period.from, to: period.to, ...(project && { project: project.id }) };
  // The days that are over do not change any more.
  const { value, error, again } = useSame(JSON.stringify(query), useAsked(StatsSchema, `/api/stats?${new URLSearchParams({ ...query, ...(find && { find }) })}`, wish.back === 0 ? now : 0));
  const choose = useRef<HTMLElement>(null);
  const wasOpen = useRef(before);
  useEffect(() => {
    // The chart that was pressed is gone with the days around this one, and so is the way back once it was taken.
    if (wasOpen.current !== before) choose.current?.querySelector<HTMLElement>(before ? 'button' : 'input:checked')?.focus({ preventScroll: true });
    wasOpen.current = before;
  }, [before]);
  const openDay = (day: string) => { if (wish.unit !== 'day') setBefore(wish); setWish({ unit: 'day', back: agoOf(day, now) }); };
  const goBack = () => { setWish(before!); setBefore(null); };

  return (
    <>
      <Fills agents={agents} now={now} />
      <header className="stats-choose" ref={choose}>
        {before && <Button icon={ArrowLeft} label={withMore(t('frame.back'), nameOf(before, periodOf(before, now, resetsAt)))} onPress={goBack} />}
        {projects.length > 1 && (
          <ProjectPicker
            button={<Button opens icon={project ? <ProjectMark of={project} /> : undefined} label={project?.name ?? t('stats.allProjects')} hint={t('stats.ofProject')} />}
            value={project?.id ?? null} only={() => true} first={[{ label: t('stats.allProjects'), on: project === null, onPress: () => setProject(null) }]} onPick={setProject}
          />
        )}
        <PeriodChoice wish={wish} period={period} units={['day', 'week', 'month', 'quarter', 'all']} onChange={(next) => { if (next.unit !== 'day') setBefore(null); setWish(next); }} />
      </header>
      {error && <Notice level="trouble" answers={<Button label={t('state.tryAgain')} onPress={again} />}>{t('stats.failed', { why: error.message })}</Notice>}
      <ReadSoFar reading={value?.older} of="numbers" />
      {!value ? !error && <p className="stats-note">{t('stats.loading')}</p>
        : value.total.turns === 0 ? <p className="stats-note">{t('stats.none', { when: nameOf(wish, period) })}</p>
        : <Board stats={value} unit={wish.unit} period={period} query={query} now={now} onDay={openDay} typed={typed} onType={setTyped} />}
      {value && <Zone zone={value.zone} again={again} />}
    </>
  );
}

/** How much of each plan is used, by the meter the gauge at the foot of the list goes by, and the way to its tab. */
function Fills({ agents, now }: { agents: AgentPlan[]; now: number }) {
  const fills = agents.flatMap((agent) => fillOf(agent, now) ?? []);
  if (fills.length === 0) return null;
  return (
    <ul className="stats-fills">
      {fills.map(({ adapter, payer, label, meter, isUsedUp }) => (
        <li key={payer} data-near-end={isNearEnd(meter) || undefined}>
          <a href={addressOf({ view: 'settings', page: `stats:${payer}` })}>
            <Logo of={adapter} />{label} <b>{share(Math.round(meter.share * 100) / 100)}</b> <small>{isUsedUp ? t('list.plan.full') : facts(meter.only, meter.span && t(`list.plan.spans.${meter.span}`))}</small>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Only said when the days are not those of the person here. */
function Zone({ zone, again }: { zone: string; again: () => void }) {
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (zone === here) return null;
  const move = async () => {
    await ask(ZoneWishSchema, '/api/stats/zone', { method: 'POST', body: { zone: here } });
    again();
  };
  return <p className="stats-note">{t('stats.zone', { zone })} <Button kind="bare" label={t('stats.zoneHere')} onPress={move} /></p>;
}
