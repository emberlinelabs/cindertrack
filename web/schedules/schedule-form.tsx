import { useId, useRef, useState } from 'react';
import { machineOf } from '../../protocol/machines.ts';
import type { AgentOptions } from '../../protocol/commands.ts';
import type { Schedule } from '../../protocol/rounds.ts';
import { useAgents } from '../chat/asked.ts';
import { ModelMenu } from '../chat/model-menu.tsx';
import { PermissionMenu } from '../chat/permission-menu.tsx';
import { useKept } from '../frame/kept.ts';
import { go, goBack, goUp } from '../frame/place.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Field } from '../parts/field.tsx';
import { Fold } from '../parts/fold.tsx';
import { Menu } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { ProjectMark } from '../parts/project-mark.tsx';
import { ProjectPicker } from '../list/project-picker.tsx';
import { Switch } from '../parts/switch.tsx';
import { Line, Stepper } from '../settings/pieces.tsx';
import '../settings/settings.css';
import { duration, t, upperFirst } from '../words/words.ts';
import { addressOfOne, send, whyNot } from './ask.ts';
import { AwakeSwitch } from './awake-line.tsx';
import { asksFirst, draftKey, draftOf, emptyDraft, lateOf, type Draft } from './draft.ts';
import { PickOne } from './pick-one.tsx';
import { WhenLines } from './when-lines.tsx';

/** Each shows one thing a clock and a prompt alone cannot do: a measure to reach, a goal with proof, a call from outside, a check that spends nothing. */
const examples = {
  closer: { begins: { kind: 'clock', cron: '0 1 * * *' }, opens: { kind: 'goal', goalId: '', sameChat: false }, until: { kind: 'measure' } },
  slowest: { begins: { kind: 'clock', cron: '0 1 * * 6' }, ownFolder: true },
  alarm: { begins: { kind: 'call' }, ownFolder: true },
  promised: { begins: { kind: 'clock', cron: '0 18 * * *' }, checkFirst: "git log -1 --since='1 day ago' --format=%h | grep -q ." },
} satisfies Record<string, Partial<Draft>>;
type Example = keyof typeof examples;
const lates = [15, 60, 720, 1440, 10_080] as const;
const percent = (cap: number | null) => (cap === null ? '' : String(Math.round(cap * 1000) / 10));
/** Undefined: that is no number we can take. */
function capOf(text: string): number | null | undefined {
  if (!text.trim()) return null;
  const value = Number(text.trim().replace(',', '.'));
  return value >= 0.1 && value <= 100 ? value / 100 : undefined;
}

/** One sheet to make a schedule or to change one: what, when, where and who, and the rarer choices folded. */
export function ScheduleForm({ schedule }: { schedule?: Schedule }) {
  const { projects: everywhere, goals } = useLists();
  // A schedule begins its chats on this computer.
  const mine = everywhere.filter(({ id }) => machineOf(id) === null);
  const [kept, setKept] = useKept<Draft | null>(draftKey(schedule?.id ?? null), null);
  const [isExample, setExample] = useState(false);
  const [isMore, setMore] = useState(false);
  const [wrong, setWrong] = useState<Partial<Record<'name' | 'prompt' | 'project' | 'goal' | 'cap', string>>>({});
  const [trouble, setTrouble] = useState('');
  const form = useRef<HTMLFormElement>(null);
  const promptId = useId();
  const draft = kept ?? (schedule ? draftOf(schedule) : emptyDraft(mine.find(({ missing }) => !missing)?.id ?? '', ''));
  // The one it has keeps its name, though its folder is gone.
  const project = mine.find(({ id }) => id === draft.projectId);
  const [cap, setCap] = useState(percent(draft.cap));
  const all = useAgents(draft.projectId);
  const agent = all?.agents.find(({ id }) => id === (draft.adapter || all.first));
  const change = (part: Partial<Draft>) => {
    setKept({ ...draft, ...part });
    // What was wrong is right until the next try.
    setWrong({});
  };
  const { opens, begins, until } = draft;
  const ofProject = goals.filter(({ projectId, state }) => projectId === draft.projectId && state !== 'dropped');
  // Its account is none of the schedule: each time it is the one that is set for the project then.
  const options: AgentOptions = { ...(draft.options ?? agent?.start ?? { model: null, effort: null, permission: 'ask', fast: false }), account: agent?.start.account };
  const setOptions = (part: Partial<AgentOptions>) => change({ adapter: agent?.id ?? draft.adapter, options: { ...options, ...part } });

  const isSaving = useRef(false);
  async function save(isOn: boolean): Promise<void> {
    const share = capOf(cap);
    const faults = {
      ...(!draft.name.trim() && { name: t('schedule.noName') }), ...(!draft.projectId && { project: t('schedule.noProject') }),
      ...(opens.kind === 'goal' && !opens.goalId && { goal: t('schedule.noGoal') }), ...(opens.kind !== 'goal' && !draft.prompt.trim() && { prompt: t('schedule.noPrompt') }), ...(share === undefined && { cap: t('schedule.wrongCap') }),
    };
    setTrouble('');
    setWrong(faults);
    if (Object.keys(faults).length > 0) {
      if (faults.cap) setMore(true);
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid], [data-wrong] button')?.focus());
      return;
    }
    // Each button holds only itself.
    if (isSaving.current) return;
    isSaving.current = true;
    const wish = { ...draft, options: draft.options && { ...draft.options, account: undefined }, adapter: draft.adapter || agent!.id, cap: share, checkFirst: draft.checkFirst?.trim() || null };
    try {
      const made = await send(schedule ? addressOfOne(schedule.id) : '/api/rounds', schedule ? wish : { ...wish, isOn });
      setKept(null);
      if (schedule) goUp({ view: 'schedules', id: schedule.id });
      else go({ view: 'schedules', id: made!.id }, { replace: true });
    } catch (error) {
      setTrouble(whyNot(error));
    } finally {
      isSaving.current = false;
    }
  }
  function from(name: Example): void {
    const its: Partial<Draft> = examples[name];
    setExample(true);
    // Nothing of another example stays; who does it, and what it may use, is the person's.
    change({ ...emptyDraft(draft.projectId, draft.adapter), options: draft.options, cap: draft.cap, ...its, name: t(`schedule.examples.${name}.name`), prompt: t(`schedule.examples.${name}.prompt`) });
    // What stands folded belongs to what one should read.
    if (its.checkFirst || its.until) setMore(true);
  }
  // An example is read first; what is changed stays on or off as it was.
  const mayBegin = !schedule && !isExample;
  const leave = () => {
    setKept(null);
    // From a message box or a goal one goes back there.
    goBack({ view: 'schedules', ...(schedule && { id: schedule.id }) });
  };

  return (
    <form className="schedule-form" ref={form} onSubmit={(event) => event.preventDefault()}>
      {!schedule && (
        <div className="schedule-from">
          <Menu
            button={<Button kind="bare" opens label={t('schedule.fromExample')} />}
            items={(Object.keys(examples) as Example[]).filter((one) => one !== 'closer' || ofProject.length > 0).map((one) => ({ label: t(`schedule.examples.${one}.name`), onPress: () => from(one) }))}
          />
        </div>
      )}
      <Field label={t('schedule.label')} value={draft.name} onChange={(name) => change({ name: name.slice(0, 80) })} wrong={wrong.name} />
      <div className="schedule-prompt">
        <label htmlFor={promptId}>{t('schedule.prompt')}</label>
        <textarea
          id={promptId} className="wrote" rows={4} value={draft.prompt} maxLength={100_000} placeholder={opens.kind === 'goal' ? t('schedule.goalWish') : undefined}
          aria-invalid={wrong.prompt ? true : undefined} aria-describedby={wrong.prompt ? `${promptId}-wrong` : undefined} onChange={(event) => change({ prompt: event.target.value })}
        />
        {wrong.prompt && <small id={`${promptId}-wrong`} role="alert">{wrong.prompt}</small>}
      </div>

      <div className="schedule-lines">
        <WhenLines begins={begins} zone={draft.zone} onChange={change} />
        <Line name={t('schedule.project')} note={wrong.project && <span role="alert">{wrong.project}</span>}>
          <span data-wrong={wrong.project ? '' : undefined}>
            <ProjectPicker
              button={<Button opens icon={project && <ProjectMark of={project} />} label={project?.name ?? t('schedule.noProject')} name={`${t('schedule.project')}: ${project?.name ?? t('schedule.noProject')}`} />}
              value={draft.projectId} only={({ id, missing }) => machineOf(id) === null && (!missing || id === draft.projectId)} onPick={(projectId) => change({ projectId, ...(opens.kind === 'goal' && { opens: { kind: 'new' } }) })} />
          </span>
        </Line>
        <Line name={t('schedule.agent')} note={(draft.options === null || asksFirst(options.permission)) && <>{draft.options === null && upperFirst(t('schedule.asAgent'))}{draft.options === null && asksFirst(options.permission) && <br />}{asksFirst(options.permission) && t('schedule.asksFirst')}</>}>
          <ModelMenu isNew hasGoal={opens.kind === 'goal'} agents={all?.agents ?? []} presets={all?.presets} agent={agent} options={options} beside={draft.projectId} onChange={setOptions} onPick={({ adapter, model, options: its }) => change({ adapter, options: its ? { model, ...its } : adapter === agent?.id ? { ...options, model } : model === null ? null : { ...(all!.agents.find(({ id }) => id === adapter)!.start), model } })} />
          <PermissionMenu agent={agent} options={options} onChange={setOptions} />
        </Line>
        <Line name={t('schedule.opens')}>
          <PickOne
            name={t('schedule.opens')} value={opens.kind} options={(['new', 'same', 'goal'] as const).map((value) => ({ value, label: t(`schedule.open.${value}`) }))}
            onChange={(kind) => change({ opens: kind === 'goal' ? { kind, goalId: '', sameChat: false } : { kind }, ...(until.kind === 'measure' && { until: { kind: 'off' } }) })}
          />
        </Line>
        {opens.kind === 'goal' && (
          <>
            <Line name={t('schedule.goal')} note={wrong.goal && <span role="alert">{wrong.goal}</span>}>
              <span data-wrong={wrong.goal ? '' : undefined}>
                <PickOne name={t('schedule.goal')} value={opens.goalId} options={ofProject.map(({ id, title }) => ({ value: id, label: title }))} none={t('schedule.noGoal')} onChange={(goalId) => change({ opens: { ...opens, goalId } })} />
              </span>
            </Line>
            <Switch label={t('schedule.sameChat')} hint={t('schedule.sameChatWhy')} on={opens.sameChat} onChange={(sameChat) => change({ opens: { ...opens, sameChat } })} />
          </>
        )}
      </div>

      <Fold name={t('schedule.others')} open={isMore} onOpen={setMore}>
        <div className="schedule-lines">
          <Switch label={t('schedule.quiet')} hint={t('schedule.quietWhy')} on={draft.quiet} onChange={(quiet) => change({ quiet })} />
          <Switch label={t('schedule.folder')} hint={t('schedule.folderWhy')} on={draft.ownFolder} onChange={(ownFolder) => change({ ownFolder })} />
          <div className="schedule-text"><Field label={t('schedule.check')} value={draft.checkFirst ?? ''} onChange={(checkFirst) => change({ checkFirst })} /><small>{t('schedule.checkWhy')}</small></div>
          <div className="schedule-text"><Field label={t('schedule.cap')} kind="number" unit={t('schedule.capUnit')} value={cap} onChange={(text) => { setCap(text); change({ cap: capOf(text) ?? null }); }} wrong={wrong.cap} /><small>{t(opens.kind === 'goal' ? 'schedule.capGoal' : 'schedule.capNote')}</small></div>
          <Line name={t('schedule.until')}>
            <PickOne
              name={t('schedule.until')} value={until.kind} options={(['off', 'rounds', ...(opens.kind === 'goal' ? ['measure' as const] : [])] as const).map((value) => ({ value, label: t(`schedule.untils.${value}`) }))}
              onChange={(kind) => change({ until: kind === 'rounds' ? { kind, count: 4 } : { kind } })}
            />
            {until.kind === 'rounds' && <Stepper name={t('schedule.count')} text={String(until.count)} end={until.count <= 1 ? -1 : until.count >= 100 && 1} onStep={(by) => change({ until: { kind: 'rounds', count: Math.min(100, Math.max(1, until.count + by)) } })} />}
          </Line>
        </div>
      </Fold>

      {(begins.kind === 'clock' || begins.kind === 'once') && (
        <Line name={t('schedule.late')}>
          <PickOne name={t('schedule.late')} value={String(lateOf(draft))} options={lates.filter((one) => begins.kind === 'clock' || (one >= 60 && one !== 720)).map((one) => ({ value: String(one), label: duration(one * 60_000) }))} onChange={(value) => change({ lateMinutes: Number(value) as Draft['lateMinutes'] })} />
        </Line>
      )}
      {begins.kind !== 'hand' && <div className="schedule-lines"><AwakeSwitch /></div>}
      {trouble && <Notice level="trouble" onClose={() => setTrouble('')}>{t('schedule.notDone', { why: trouble })}</Notice>}
      {isExample && <p className="schedules-note">{t('schedule.isExample')}</p>}
      <footer>
        <Button kind="main" label={t(mayBegin ? 'schedule.saveOn' : 'schedule.save')} onPress={() => save(mayBegin)} />
        {mayBegin && <Button label={t('schedule.saveOff')} onPress={() => save(false)} />}
        <Button kind="bare" label={t('schedule.cancel')} onPress={leave} />
      </footer>
    </form>
  );
}
