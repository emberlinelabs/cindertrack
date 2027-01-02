import { CalendarClock, Plus } from 'lucide-react';
import type { Schedule } from '../../protocol/rounds.ts';
import type { ProjectLine } from '../../protocol/wire.ts';
import { addressOf, go } from '../frame/place.ts';
import { useClock } from '../list/clock.ts';
import { goneFor } from '../list/times.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { EmptyState } from '../parts/empty-state.tsx';
import { Mark } from '../parts/mark.tsx';
import { ProjectName } from '../parts/project-mark.tsx';
import { Row } from '../parts/row.tsx';
import { t } from '../words/words.ts';
import { groupOf, markOf, wordsOf, type Group } from './outcome.ts';
import { momentWords, whenWords } from './when.ts';

function Line({ schedule, project }: { schedule: Schedule; project: ProjectLine | undefined }) {
  const { id, name, begins, zone, isOn, isOver, next, running, last, paused } = schedule;
  const since = running?.beganAt ?? null;
  const end = useClock((now) => (running ? (since === null ? wordsOf(running) : goneFor(now - since)) : isOn ? (next[0] ? momentWords(next[0], now) : t('schedule.waitsFor')) : t(isOver ? 'schedule.isOver' : 'schedule.off')));
  const shown = running ?? last;
  // What went well says nothing.
  const how = running ? wordsOf(running) : schedule.proposal ? t('schedule.proposal') : paused?.why === 'no-change' || paused?.why === 'failed' ? t(`schedule.paused.${paused.why}`) : last && !['done', 'quiet', 'no-need'].includes(last.how!) ? t('schedule.last', { how: wordsOf(last) }) : null;
  const isAsking = groupOf(schedule) === 'asks';
  return (
    <Row
      lead={<Mark state={isAsking ? 'asks' : shown ? markOf(shown) : 'queued'} label={isAsking ? t('schedule.groups.asks') : shown ? wordsOf(shown) : t('schedule.noRuns')} />}
      name={name} href={addressOf({ view: 'schedules', id })} end={<time>{end}</time>}
      under={<>{project && <ProjectName of={project} />}{!(isAsking && how) && <span>{whenWords(begins, zone)}</span>}{how && <span className="schedule-how" data-loud={isAsking || undefined}>{how}</span>}</>}
    />
  );
}

/** Those that wait for the person first, then by when they come next, then what is off. */
export function ScheduleList({ schedules }: { schedules: Schedule[] }) {
  const { projects } = useLists();
  const byId = new Map(projects.map((project) => [project.id, project]));
  if (schedules.length === 0) {
    return (
      <EmptyState icon={CalendarClock} act={<Button icon={Plus} label={t('schedule.new')} onPress={() => go({ view: 'schedules', id: 'new' })} />}>{t('schedule.none')}</EmptyState>
    );
  }
  const groups = Map.groupBy(schedules, groupOf);
  return (['asks', 'on', 'off'] satisfies Group[]).map((group) => {
    const mine = groups.get(group);
    if (!mine) return null;
    return (
      <section key={group} className="schedule-group" data-group={group} aria-label={t(`schedule.groups.${group}`)}>
        <h2>{t(`schedule.groups.${group}`)} <span>{mine.length}</span></h2>
        {mine.map((schedule) => <Line key={schedule.id} schedule={schedule} project={byId.get(schedule.projectId)} />)}
      </section>
    );
  });
}
