import { Copy, Ellipsis, Play, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { Schedule } from '../../protocol/rounds.ts';
import { visible } from '../../protocol/visible.ts';
import { useAgents } from '../chat/asked.ts';
import { useKept } from '../frame/kept.ts';
import { addressOf, go, goUp } from '../frame/place.ts';
import { useClock } from '../list/clock.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Menu } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { ProjectName } from '../parts/project-mark.tsx';
import { Switch } from '../parts/switch.tsx';
import { Line } from '../settings/pieces.tsx';
import '../settings/settings.css';
import { duration, said, share, t } from '../words/words.ts';
import { addressOfOne, remove, send, whyNot } from './ask.ts';
import { AwakeWords } from './awake-line.tsx';
import { CallPart } from './call-part.tsx';
import { asksFirst, copyOf, draftKey, lateOf, useAgentNames, type Draft } from './draft.ts';
import { usedText } from './outcome.ts';
import { RunList, type Attempt } from './run-list.tsx';
import { momentWords, whenWords } from './when.ts';

/** For a press that can fail: why it did, until the next one. */
export function useTrouble(): { trouble: ReactNode; attempt: Attempt } {
  const [why, setWhy] = useState<string | null>(null);
  const attempt: Attempt = async (work) => {
    setWhy(null);
    await work().catch((error) => setWhy(whyNot(error)));
  };
  return { trouble: why && <Notice level="trouble" onClose={() => setWhy(null)}>{t('schedule.notDone', { why })}</Notice>, attempt };
}

/** One schedule: when it runs, what waits for the person, what came of it, and what it does. */
export function SchedulePage({ schedule }: { schedule: Schedule }) {
  const { id, name, begins, zone, isOn, isOver, next, running, runs, used, proposal } = schedule;
  const { trouble, attempt } = useTrouble();
  const [isRemoving, setRemoving] = useState(false);
  const [, setDraft] = useKept<Draft | null>(draftKey(null), null);
  const comes = useClock((now) => (isOn && next[0] ? t('schedule.next', { time: momentWords(next[0], now) }) : ''));
  const isAllNew = proposal !== null && proposal.change === null;
  return (
    <article className="schedule-page">
      <header>
        <h2><bdi>{name}</bdi></h2>
        {!isAllNew && <Switch label={t(isOn ? 'schedule.on' : 'schedule.groups.off')} on={isOn} onChange={(on) => void attempt(() => send(addressOfOne(id, '/switch'), { isOn: on }))} off={isOver && !isOn ? t('schedule.isOver') : undefined} />}
        <p>{[whenWords(begins, zone), comes].filter(Boolean).join('. ')}</p>
        {runs > 0 && <p>{t('schedule.used', { count: runs, used: usedText(used) ?? share(0) })}</p>}
      </header>
      {trouble}
      <Waits schedule={schedule} attempt={attempt} />
      {!isAllNew && (
        <div className="schedule-acts">
          <Button icon={Play} label={t('schedule.run')} busy={running !== null && t(running.isAsking ? 'schedule.groups.asks' : 'list.groups.working')} onPress={() => attempt(() => send(addressOfOne(id, '/run')))} />
          <Button label={t('schedule.change')} onPress={() => go({ view: 'schedules', id, change: true })} />
          <Menu
            button={<Button icon={Ellipsis} hint={t('schedule.more')} />}
            items={[{ label: t('schedule.copy'), icon: Copy, onPress: () => { setDraft(copyOf(schedule)); go({ view: 'schedules', id: 'new' }); } }, 'line', { label: t('schedule.remove'), icon: Trash2, danger: true, onPress: () => setRemoving(true) }]}
          />
        </div>
      )}
      <RunList schedule={schedule} attempt={attempt} />
      <Does schedule={schedule} />
      {begins.kind === 'call' && <CallPart schedule={schedule} />}
      <Dialog
        name={t('schedule.removeName', { name })} open={isRemoving} onClose={() => setRemoving(false)}
        answers={<><Button label={t('schedule.cancel')} onPress={() => setRemoving(false)} /><Button label={t('schedule.removeYes')} onPress={() => attempt(async () => { await remove(id); goUp({ view: 'schedules' }); })} /></>}
      >
        <p>{t('schedule.removeWhy')}</p>
      </Dialog>
    </article>
  );
}

/** What somebody has to say yes to, or should know, before it goes on. */
function Waits({ schedule: { id, proposal, paused, isOver, isOn, trouble }, attempt }: { schedule: Schedule; attempt: Attempt }) {
  const answer = (agreed: boolean) => attempt(async () => { if (!(await send(addressOfOne(id, '/proposal'), { agreed, at: proposal?.at }))) goUp({ view: 'schedules' }); });
  return (
    <>
      {proposal && (
        <Notice level="info" name={t(proposal.change ? 'schedule.proposalChange' : 'schedule.proposal')} answers={<><Button kind="main" label={t('schedule.agree')} onPress={() => answer(true)} /><Button label={t('schedule.refuse')} onPress={() => answer(false)} /></>}>
          <a href={addressOf({ view: 'chat', chatId: proposal.chatId })}>{t('schedule.seeChat')}</a>
        </Notice>
      )}
      {!proposal && paused && paused.why !== 'person' && (
        paused.why === 'no-change' ? <NoChange id={id} attempt={attempt} /> : <Notice level={paused.why === 'failed' ? 'trouble' : 'info'}>{t(`schedule.paused.${paused.why}`)}</Notice>
      )}
      {isOver && !isOn && <Notice level="info">{t('schedule.over')}</Notice>}
      {trouble && <Notice level="trouble">{t('schedule.trouble', { why: said(trouble) })}</Notice>}
    </>
  );
}

/** Two rounds in a row changed nothing. Switching it on again is the yes. */
export function NoChange({ id, attempt }: { id: string; attempt: Attempt }) {
  return (
    <Notice level="info" name={t('schedule.paused.no-change')} answers={<Button label={t('schedule.goOn')} onPress={() => attempt(() => send(addressOfOne(id, '/switch'), { isOn: true }))} />}>
      {t('schedule.stayOff')}
    </Notice>
  );
}

function Does({ schedule }: { schedule: Schedule }) {
  const { projectId, prompt, adapter, options, opens, ownFolder, quiet, checkFirst, cap, begins, until } = schedule;
  const { projects, goals } = useLists();
  const project = projects.find(({ id }) => id === projectId);
  const nameOf = useAgentNames(projectId);
  const goal = opens.kind === 'goal' ? goals.find((one) => one.id === opens.goalId) : undefined;
  const start = useAgents(projectId)?.agents.find(({ id }) => id === adapter)?.start;
  return (
    <section className="leaf-part schedule-does">
      <header><h2>{t('schedule.does')}</h2></header>
      <div className="leaf-rows">
        {prompt && <blockquote><bdi>{prompt}</bdi></blockquote>}
        <Line name={t('schedule.project')}>{project ? <ProjectName of={project} /> : t('schedule.wrong.no-project')}</Line>
        <Line name={t('schedule.agent')} note={asksFirst(options?.permission ?? start?.permission) && t('schedule.asksFirst')}><span>{nameOf(adapter, options)}</span></Line>
        <Line name={t('schedule.opens')}><span>{t(`schedule.open.${opens.kind}`)}</span>{goal && <a href={addressOf({ view: 'goal', goalId: goal.id })}><bdi>{goal.title}</bdi></a>}</Line>
        {checkFirst && <Line name={t('schedule.check')}><code>{visible(checkFirst)}</code></Line>}
        {ownFolder && <Line name={t('schedule.folder')} note={t('schedule.folderWhy')} />}
        {quiet && <Line name={t('schedule.quiet')} note={t('schedule.quietWhy')} />}
        {cap !== null && <Line name={t(opens.kind === 'goal' ? 'schedule.capRound' : 'schedule.capNow', { share: share(cap) })} />}
        {until.kind !== 'off' && <Line name={t('schedule.until')}><span>{until.kind === 'rounds' ? t('schedule.everyRounds', { count: until.count }) : t('schedule.untils.measure')}</span></Line>}
        {begins.kind !== 'hand' && <p className="schedules-note">{(begins.kind === 'clock' || begins.kind === 'once') && `${t('schedule.lateWhole', { time: duration(lateOf(schedule) * 60_000) })} `}<AwakeWords /></p>}
      </div>
    </section>
  );
}
