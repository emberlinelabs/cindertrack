import type { Goal } from '../../protocol/goals.ts';
import type { Schedule } from '../../protocol/rounds.ts';
import { addressOf } from '../frame/place.ts';
import { useClock } from '../list/clock.ts';
import { Button } from '../parts/button.tsx';
import { Mark } from '../parts/mark.tsx';
import { Notice } from '../parts/notice.tsx';
import { share, t } from '../words/words.ts';
import { useRuns, useSchedules } from './ask.ts';
import { markOf, nowOf, usedText, wordsOf } from './outcome.ts';
import { Changed } from './run-list.tsx';
import { NoChange, useTrouble } from './schedule-page.tsx';
import { momentWords, whenWords } from './when.ts';
import './schedules.css';

/** The rounds of a goal that is done again and again: when the next one comes, what each changed, and the question when nothing changes any more. */
export function GoalRounds({ goal }: { goal: Goal }) {
  const { value, error, again } = useSchedules();
  if (error && !value) return <NotRead why={error.message} again={again} />;
  const mine = value?.schedules.filter(({ opens }) => opens.kind === 'goal' && opens.goalId === goal.id) ?? [];
  return mine.map((schedule) => <Rounds key={schedule.id} schedule={schedule} goal={goal} />);
}
const NotRead = ({ why, again }: { why: string; again(): void }) => <Notice level="trouble">{t('schedule.failed', { why })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>;

function Rounds({ schedule, goal }: { schedule: Schedule; goal: Goal }) {
  const { id, begins, zone, isOn, next, cap, paused } = schedule;
  const { value, error, again } = useRuns(id);
  const { trouble, attempt } = useTrouble();
  const now = useClock((at) => Math.floor(at / 60_000)) * 60_000;
  const measured = (round: number | null) => goal.proofs.filter((proof) => proof.kind === 'measure' && proof.round === round && proof.value);
  return (
    <section className="goal-rounds">
      <h3>{t('schedule.rounds')}</h3>
      <div>
        <p>
          <a href={addressOf({ view: 'schedules', id })}>{whenWords(begins, zone)}</a>
          {[isOn && next[0] && t('schedule.next', { time: momentWords(next[0], now) }), !isOn && t('schedule.off'), cap !== null && t('schedule.capRound', { share: share(cap) })].filter(Boolean).map((text) => <span key={text as string}>{text}</span>)}
        </p>
        {paused?.why === 'no-change' && <NoChange id={id} attempt={attempt} />}
        {trouble}
        {error && !value && <NotRead why={error.message} again={again} />}
        <ol>
          {(value?.runs ?? []).slice(0, 12).map((run) => {
            const said = run.note ?? (run.how === 'capped' ? null : nowOf(run.how, isOn));
            return (
              <li key={run.id}>
                <Mark state={markOf(run)} label={wordsOf(run)} />
                <p>
                  {run.goalRound !== null && <b>{t('schedule.round', { round: run.goalRound })}</b>}
                  <span>{run.how === 'done' && run.changed !== null ? t(run.changed ? 'schedule.changedYes' : 'schedule.changedNo') : wordsOf(run)}</span>
                  {measured(run.goalRound).map((proof) => <span key={proof.id}><bdi>{proof.text}</bdi> {proof.value}</span>)}
                  {run.chatId && <a href={addressOf({ view: 'chat', chatId: run.chatId })}>{t('schedule.openChat')}</a>}
                </p>
                <span><time>{momentWords(run.beganAt ?? run.dueAt, now)}</time><span>{usedText(run.used)}</span></span>
                {run.found && <small><bdi>{run.found}</bdi></small>}
                {run.files && run.files.count > 0 && <small className="run-files"><Changed files={run.files} /></small>}
                {said && <small><bdi>{said}</bdi></small>}
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
