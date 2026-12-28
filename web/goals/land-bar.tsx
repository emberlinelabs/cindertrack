import { useEffect, useState } from 'react';
import type { Goal, GoalLine } from '../../protocol/goals.ts';
import type { Action } from '../../protocol/wire.ts';
import { useUnsent } from '../chat/asks.ts';
import { act } from '../live/act.ts';
import { useLineTo } from '../live/machines.ts';
import { useGoal, useLists } from '../live/use-store.ts';
import { AskMore } from '../parts/ask-more.tsx';
import { Button } from '../parts/button.tsx';
import { Code } from '../parts/code.tsx';
import { Fold } from '../parts/fold.tsx';
import { Mark } from '../parts/mark.tsx';
import { Notice } from '../parts/notice.tsx';
import { Split } from '../parts/split.tsx';
import { t, type WordKey } from '../words/words.ts';
import { useAlso } from './apart.tsx';
import { useCommitter } from './committer.tsx';
import { courseOf } from './goal-line.tsx';
import { useBring } from './ignored.tsx';
import { InWay } from './in-way.tsx';
import { useNames } from './names.ts';
import { TakeBack } from './take-back.tsx';
import { useGoalPage, useStepsBack } from './use-goal-page.ts';
import './land-bar.css';

/** The act by its name, with the branch it is done to. The core's key says what will be done: `land.merge.after` merges and has no server to push to. */
export function nameOfAct({ key, values: { branch = '', into = '' } }: NonNullable<Goal['lands']>): string {
  const [, what = ''] = key.split('.');
  // Where the work is on that branch itself, nothing is merged.
  const isThere = branch === into;
  const names: Record<string, WordKey> = {
    commit: 'goal.land.commit', merge: isThere ? 'goal.land.commit' : 'goal.land.merge', 'merge-push': isThere ? 'goal.land.commitPush' : 'goal.land.mergePush', 'pull-request': 'goal.land.pullRequest',
  };
  return t(names[what] ?? 'goal.land.any', { branch, into });
}

/** Its agent only said that there is nothing to run, or the person wanted to see it without. */
const isUnchecked = ({ known }: GoalLine) => known.every(({ kind }) => kind === 'missing');
const wasRead = ({ known }: GoalLine) => known.some(({ kind }) => kind === 'read' || kind === 'tried');

/** What the landing did, with what of it did not go as it should. */
function Landed({ landed: { what, text } }: { landed: NonNullable<Goal['landed']> }) {
  const { request, after } = what;
  return (
    <>
      <p><bdi>{text}</bdi></p>
      {request?.address && <a href={request.address} target="_blank" rel="noreferrer">{t(request.opened ? 'goal.toRequest' : 'goal.openRequest')}</a>}
      {after && after.state !== 'ok' && (
        <Notice level="trouble">{t(`goal.after.${after.state}`)}{'said' in after && after.said && <Code text={after.said} />}</Notice>
      )}
    </>
  );
}

/** What can be done with a goal as a whole. The words over the button and what it does come from the same place in the core. */
export function LandBar({ goalId }: { goalId: string }) {
  const round = useGoal(goalId)?.round;
  return <BarOf key={`${goalId}/${round}`} goalId={goalId} />;
}

/** Of this round of this goal alone: what went wrong with one is not said of the next. */
function BarOf({ goalId }: { goalId: string }) {
  const goal = useGoal(goalId);
  const { value, again } = useGoalPage(goalId);
  // What was read before it went on says what a press would have done then.
  const opened = value?.state === goal?.state ? value : null;
  const { also } = useAlso(goalId, opened?.apart ?? []);
  const [bring] = useBring(goalId);
  const [isReading, setReading] = useState(false);
  /** What the person made of the message, until they press, also after the page was loaded anew; null: as the core has it. */
  const [written, setWritten] = useUnsent<string | null>(`message ${goalId}/${goal?.round}`, null);
  const isAway = useLineTo(goalId).is !== 'on';
  const stepsBack = useStepsBack(goal?.leadChatId ?? '');
  const isBeingRead = useLists().chats.some(({ helper }) => helper?.goalId === goalId && helper.role !== null && helper.state !== 'ended');
  const [doing, setDoing] = useState<Action['type'] | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const taken = (opened?.apart ?? []).filter(({ path, committed }) => !committed && also.some((file) => file.path === path)).length;
  const committer = useCommitter(goal, opened?.lands ?? null, taken);
  const nameOf = useNames();
  const isNew = goal?.landedAlone === true;
  // Opened is seen. Without a line it is said once there is one.
  useEffect(() => { if (isNew) void act({ type: 'goal-seen', goalId }).catch(() => {}); }, [isNew, goalId]);
  if (!goal || goal.state === 'dropped') return null;
  const { state, round, step = 'commit' } = goal;
  // Its code may still be on its own branch alone: then that is said, and what brings it home stands here.
  if (state === 'done' && !opened?.lands) {
    return opened?.landed ? (
      <footer className="land-bar" data-state="done">
        {goal.back !== 'done' && <Landed landed={opened.landed} />}
        {opened.stuck && <Notice level="trouble" answers={<InWay goalId={goalId} />}><bdi>{opened.stuck.text}</bdi></Notice>}
        <TakeBack goal={goal} takesBack={opened.takesBack} landed={opened.landed.what} />
      </footer>
    ) : null;
  }
  // What works or asks has nothing to press here: its question stands with it, and dropping it is in its menu.
  if (state === 'working' || state === 'needs-you') return null;
  const isReady = state === 'ready';
  // Pressed already, or it lands by itself: what is left to say is no.
  const course = courseOf(goal, nameOf);
  const isPressed = goal.waitsToLand !== undefined || goal.commitsFirst === true;
  const { lands = null, stuck = null, apart = [] } = opened ?? {};
  const staying = apart.filter(({ path, committed }) => !committed && !also.some((file) => file.path === path)).length;
  // Then there is nothing to commit, and a press only ends the goal.
  const nothing = also.length === 0 ? lands?.nothing : undefined;

  async function press(action: Action): Promise<void> {
    setDoing(action.type);
    setTrouble(null);
    await act(action).catch((error: Error) => {
      setTrouble(error.message);
      // It may have been pressed for something that is not there any more.
      again();
    });
    setDoing(null);
  }
  const off = isAway || doing !== null;
  // Then a landing is not what is due: somebody has to look at it first.
  const isBare = isReady && !isPressed && lands !== null && !nothing && isUnchecked(goal);
  const message = written ?? opened?.message ?? '';
  const mayWrite = isReady && !isPressed && lands && !nothing && committer?.by !== 'agent' && opened?.message !== undefined;

  const landing = (its: NonNullable<Goal['lands']>) => (
    <Button
      kind={isReady && !nothing && !stepsBack && !isBare ? 'main' : 'plain'} label={nothing ? t('goal.end') : nameOfAct(its)} off={off} busy={doing === 'goal-land' && t('goal.landing')}
      onPress={() => press({ type: 'goal-land', goalId, seen: its.seen, also, bring, ...(mayWrite && written?.trim() && { commitMessage: written.trim() }), ...(committer && { commits: committer.by }) })}
    />
  );

  return (
    <footer className="land-bar" data-state={state}>
      {course ? <p role="status">{course}</p> : state === 'landing' && <p role="status">{t(`goal.steps.${step}`)}</p>}
      {state !== 'landing' && stuck && <Notice level="trouble" answers={<InWay goalId={goalId} />}><bdi>{stuck.text}</bdi></Notice>}
      {isBare && <p className="land-bar-bare"><Mark state="unchecked" />{t('goal.nothingChecked')}</p>}
      {state !== 'landing' && lands && <p><bdi>{nothing ?? committer?.says ?? lands.text}</bdi>{staying > 0 && ` ${t('goal.apart.stay', { count: staying })}`}</p>}
      {mayWrite && (
        <Fold name={t('goal.message')} sum={!isReading && message.split('\n')[0] !== goal.title && <bdi>{message.split('\n')[0]}</bdi>} open={isReading} onOpen={setReading}>
          <textarea className="land-bar-message" aria-label={t('goal.message')} dir="auto" rows={3} value={message} readOnly={doing !== null} onChange={(event) => setWritten(event.target.value)} />
        </Fold>
      )}
      {trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{trouble}</Notice>}
      {isAway && <p className="land-bar-away">{t('goal.away')}</p>}
      {state !== 'landing' && (
        <div className="land-bar-acts">
          {isReady && !wasRead(goal) && <Button kind={isBare && !isBeingRead && !stepsBack ? 'main' : 'bare'} label={t('goal.askReview')} off={off} busy={doing === 'goal-check' && t('goal.asking')} onPress={() => press({ type: 'goal-check', goalId, round, kind: 'read' })} />}
          {/* Also without a line: somebody may be writing in it. Then the sending says why it cannot be. */}
          {isReady && <AskMore kind="plain" about={t('goal.requestChanges')} keptAs={`changes ${goalId}/${round}`} onSend={(text) => act({ type: 'goal-send-back', goalId, round, text })} />}
          {isReady && course && <Button label={t('goal.notYet')} off={off} busy={doing === 'goal-not-yet' && t('goal.notYet')} onPress={() => press({ type: 'goal-not-yet', goalId })} />}
          {lands && !isPressed && (committer?.items && !nothing ? <Split button={landing(lands)} choose={t('goal.committer')} items={committer.items} /> : landing(lands))}
        </div>
      )}
    </footer>
  );
}
