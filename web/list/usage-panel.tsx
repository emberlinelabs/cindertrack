import { ChevronRight } from 'lucide-react';
import { CourseSchema, type Course } from '../../protocol/stats.ts';
import { addressOf } from '../frame/place.ts';
import { useAsked } from '../live/use-asked.ts';
import { Logo } from '../parts/logo.tsx';
import { ScrollArea } from '../parts/scroll-area.tsx';
import { ageOf, useFreshPlan } from '../stats/fresh-plan.ts';
import { duration, facts, t, until, upperFirst } from '../words/words.ts';
import { fillOf, groupsOf, heardOf, isNearEnd, isUnused, partOf, payerIn, type AgentPlan, type Meter } from './plans.ts';
import { clockOf } from './times.ts';
import './usage-panel.css';

/** What the gauge of `usage.tsx` opens: all of the plans. It comes with the talk. */
export function UsagePanel({ agents, now }: { agents: AgentPlan[]; now: number }) {
  // Whoever opens it wants the numbers of now: asked anew where they are older than the core lets be.
  useFreshPlan();
  const { value: course } = useAsked(CourseSchema, '/api/stats/course');
  return (
    <div className="usage-panel" data-first="" tabIndex={-1}>
      <h3>{t('stats.name')}</h3>
      <ScrollArea>{agents.map((agent) => <OfAgent key={payerIn(agent)} agent={agent} now={now} week={course?.meters.find(({ adapter }) => adapter === payerIn(agent))} />)}</ScrollArea>
      <a className="usage-all" href={addressOf({ view: 'settings', page: `stats:${payerIn(agents[0]!)}` })}>{t('list.plan.details')}</a>
    </div>
  );
}

function OfAgent({ agent, now, week }: { agent: AgentPlan; now: number; week: Course['meters'][number] | undefined }) {
  const { adapter, label, meters, held } = agent;
  const heard = heardOf(agent, now);
  const stopped = fillOf(agent, now);
  const ahead = stopped?.isUsedUp ? null : week?.ahead;
  const pace = ahead && (ahead.share < 1 ? t('list.plan.pace', { share: partOf(ahead.share) }) : t('stats.ends', { ends: clockOf(ahead.at, now), before: duration(week!.to - ahead.at) }));
  // The oldest of them: a number is not passed off as newer than it is.
  const readAt = Math.min(...heard.map(({ at }) => at));
  const isOld = heard.length > 0 && ageOf([{ at: readAt }], now) !== null;
  return (
    <section>
      <a href={addressOf({ view: 'settings', page: `stats:${payerIn(agent)}` })}><Logo of={adapter} /><bdi>{label}</bdi>{(agent.who ?? agent.plan) && <small><bdi>{facts(agent.who, agent.plan)}</bdi></small>}<ChevronRight className="small" /></a>
      {heard.length === 0 && <p>{t('list.plan.silent', { agent: label, time: clockOf(Math.max(...meters.map(({ at }) => at)), now) })}</p>}
      {groupsOf(heard).map((group) => (isUnused(group)
        ? <p key={group.name}>{t('list.plan.notUsed', { what: upperFirst(group.name!) })}</p>
        : (
          <div key={group.name}>
            {group.name !== null && <h4><bdi>{upperFirst(group.name)}</bdi></h4>}
            <ul>{group.meters.map((meter) => <Line key={meter.id} meter={meter} now={now} />)}</ul>
            {group.name === null && pace && <p>{pace}</p>}
          </div>
        )))}
      {stopped?.isUsedUp && <p>{stopped.until === null ? t('list.plan.blockedOpen') : t('list.plan.blocked', { time: clockOf(stopped.until, now) })}</p>}
      {isOld && <p>{t('list.plan.readAt', { time: clockOf(readAt, now) })}</p>}
      {held.length > 0 && <p>{t('list.plan.held', { count: held.length })}</p>}
    </section>
  );
}

function Line({ meter: { span, share: used, resetsAt, blocked }, now }: { meter: Meter; now: number }) {
  const goesOn = resetsAt !== null && resetsAt > now ? resetsAt : null;
  return (
    <li data-near-end={isNearEnd({ share: used, blocked }) || undefined}>
      <span className="sr-only">{facts(span && t(`list.plan.spans.${span}`), t('list.plan.used', { share: partOf(used) }), goesOn !== null && t('list.plan.anew', { time: clockOf(goesOn, now) }))}</span>
      <span aria-hidden="true">{span && t(`list.plan.short.${span}`)}</span>
      <svg aria-hidden="true">{used > 0 && <rect width={`${Math.max(3, used * 100)}%`} height="100%" rx="2.5" />}</svg>
      <b aria-hidden="true">{partOf(used)}</b>
      <span aria-hidden="true" title={goesOn === null ? undefined : t('list.plan.anew', { time: clockOf(goesOn, now) })}>{goesOn !== null && until(goesOn, now)}</span>
    </li>
  );
}
