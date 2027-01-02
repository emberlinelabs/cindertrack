import { useState } from 'react';
import type { RoundRun, Schedule } from '../../protocol/rounds.ts';
import { Own } from '../frame/own.tsx';
import { addressOf } from '../frame/place.ts';
import { useClock } from '../list/clock.ts';
import { goneFor } from '../list/times.ts';
import { Button } from '../parts/button.tsx';
import { Counts } from '../parts/counts.tsx';
import { Fold } from '../parts/fold.tsx';
import { Mark } from '../parts/mark.tsx';
import { duration, t } from '../words/words.ts';
import { addressOfOne, send, useRuns } from './ask.ts';
import { foldQuiet, markOf, nowOf, usedText, wordsOf } from './outcome.ts';
import { momentWords } from './when.ts';

const atFirst = 20;

function Run({ run, isOn, attempt, scheduleId }: { run: RoundRun; isOn: boolean; attempt: Attempt; scheduleId: string }) {
  const { why, dueAt, beganAt, endedAt, note, chatId, goalId, goalRound, refused, changed, files, found, used, again } = run;
  const when = useClock((now) => momentWords(beganAt ?? dueAt, now));
  const took = useClock((now) => (beganAt === null ? '' : duration(Math.max(1000, (endedAt ?? now) - beganAt))));
  const late = beganAt === null || why !== 'time' ? 0 : beganAt - dueAt;
  const said = [note, refused > 0 && t('schedule.refused', { count: refused }), !(note && run.how === 'asks') && nowOf(run.how, isOn)].filter(Boolean);
  return (
    <li className="run">
      <Mark state={markOf(run)} />
      <p>
        <time dateTime={new Date(dueAt).toISOString()}>{when}</time><span>{wordsOf(run)}</span>{changed !== null && <span>{t(changed ? 'schedule.changedYes' : 'schedule.changedNo')}</span>}{why !== 'time' && <small>{t(`schedule.why.${why}`)}</small>}
        {late >= 60_000 && <small>{t('schedule.lateBy', { time: goneFor(late) })}</small>}
        {chatId && <a href={addressOf({ view: 'chat', chatId })}>{t('schedule.openChat')}</a>}
        {goalId && <a href={addressOf({ view: 'goal', goalId })}>{goalRound === null ? t('schedule.openGoal') : t('schedule.round', { round: goalRound })}</a>}
      </p>
      <span className="run-end"><span>{took}</span><span>{usedText(used)}</span></span>
      {found && <p className="run-found"><bdi>{found}</bdi></p>}
      {files && files.count > 0 && <p className="run-files"><Changed files={files} /></p>}
      {said.length > 0 && <div className="run-said">{said.map((text) => <p key={text as string}><bdi>{text}</bdi></p>)}</div>}
      {again && <div className="run-again"><Button label={t('schedule.runAgain')} onPress={() => attempt(() => send(addressOfOne(scheduleId, '/run')))} /></div>}
    </li>
  );
}

/** The files of a round by name, as many as there is room to read. */
export function Changed({ files: { count, list } }: { files: NonNullable<RoundRun['files']> }) {
  const shown = list.slice(0, 4);
  return (
    <>
      {shown.map(({ path, added, removed }) => <span key={path}><bdi title={path}>{path.split('/').at(-1)}</bdi> <Counts added={added} removed={removed} /></span>)}
      {count > shown.length && <span>{t('schedule.moreFiles', { count: count - shown.length })}</span>}
    </>
  );
}

export type Attempt = (work: () => Promise<unknown>) => Promise<void>;

function Quiet({ runs, ...rest }: { runs: RoundRun[]; isOn: boolean; attempt: Attempt; scheduleId: string }) {
  const [isOpen, setOpen] = useState(false);
  const day = new Intl.DateTimeFormat(document.documentElement.lang || 'en', { day: 'numeric', month: 'numeric' });
  const span = t('schedule.span', { from: day.format(runs.at(-1)!.dueAt), to: day.format(runs[0]!.dueAt) });
  return <li><Fold name={t('schedule.quietRuns', { count: runs.length })} sum={span} open={isOpen} onOpen={setOpen}><ul>{runs.map((run) => <Run key={run.id} run={run} {...rest} />)}</ul></Fold></li>;
}

/** What ran and what did not, newest first. */
export function RunList({ schedule: { id, isOn }, attempt }: { schedule: Schedule; attempt: Attempt }) {
  const { value } = useRuns(id);
  const [most, setMost] = useState(atFirst);
  if (!value) return null;
  const entries = foldQuiet(value.runs);
  const rest = { isOn, attempt, scheduleId: id };
  return (
    <section className="leaf-part">
      <header><h2>{t('schedule.runs')}</h2></header>
      <Own is="RunLine" runs={value.runs} />
      <div className="leaf-rows">
        {entries.length === 0 ? <p className="schedules-note">{t('schedule.noRuns')}</p> : (
          <ul className="runs">{entries.slice(0, most).map((one) => (Array.isArray(one) ? <Quiet key={one[0]!.id} runs={one} {...rest} /> : <Run key={one.id} run={one} {...rest} />))}</ul>
        )}
        {entries.length > most && <div className="leaf-acts"><Button kind="bare" label={t('schedule.moreRuns', { count: entries.length - most })} onPress={() => setMost(entries.length)} /></div>}
      </div>
    </section>
  );
}
