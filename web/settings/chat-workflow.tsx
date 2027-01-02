import { Undo2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { LevelSchema, type Level } from '../../protocol/goals.ts';
import { SettingsSchema } from '../../protocol/services.ts';
import { newId } from '../../protocol/ids.ts';
import { WorkflowSchema, type Workflow } from '../../protocol/workflows.ts';
import { draftOf, writeDraft, type Draft } from '../chat/draft.ts';
import { useKept } from '../frame/kept.ts';
import { layWorkflowOf } from '../frame/laid-for.ts';
import { act } from '../live/act.ts';
import { useAnswer } from '../live/answers.ts';
import { useHasWorkflow } from '../live/machines.ts';
import { projectOfNew } from '../live/not-yet.ts';
import { useAsked } from '../live/use-asked.ts';
import { useGoalPage } from '../goals/use-goal-page.ts';
import { useChat, useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import { Loaded } from './desk/shared.tsx';
import { Leaf, Part, useAttempt } from './pieces.tsx';
import { Laying } from './workflow-page.tsx';
import { Pick as Choose } from './workflow-step.tsx';
import { samples } from './workflow-tree.ts';
import './settings.css';
import './desk/desk.css';
import '../layouts/settings.css';
import './chat-workflow.css';

const OfChatSchema = z.object({ level: LevelSchema, workflow: WorkflowSchema.nullable() });
/** The schema puts what it reads in one order, whoever wrote it. */
const asText = (its: Workflow | null) => JSON.stringify(its && WorkflowSchema.parse(its));

/** The workflow of one chat over that chat, laid as those in the settings are. `of`: the chat, or the name of a new one (`new:` and its project). */
export function ChatWorkflow({ of }: { of: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current!.showModal();
    // Not its first button: that closes it, and would show its tip.
    dialog.current!.focus();
  }, []);
  const close = () => dialog.current!.close();
  /** The press began beside it. One that marks words in a field may end there too. */
  const isBeside = useRef(false);
  return (
    <dialog
      className="chat-workflow" ref={dialog} tabIndex={-1} aria-label={t('settings.flow.forChat')} onClose={() => layWorkflowOf(null)}
      onPointerDown={(event) => { isBeside.current = event.target === event.currentTarget; }}
      // A link leads to a place in the talk, which this would cover.
      onClick={(event) => { if ((isBeside.current && event.target === event.currentTarget) || (event.target as Element).closest('a')) close(); }}
    >
      <div className="desk">
        <Leaf name={t('settings.flow.forChat')} aside={<Button icon={X} hint={t('chat.close')} onPress={close} />} note={t('settings.flow.forChatNote')}><OfChat of={of} onDone={close} /></Leaf>
      </div>
    </dialog>
  );
}

function OfChat({ of, onDone }: { of: string; onDone: () => void }) {
  const ofNew = projectOfNew(of);
  const chat = useChat(of);
  const hasOne = useHasWorkflow(of);
  const projectId = ofNew ?? (hasOne ? chat?.projectId : undefined);
  const settings = useAnswer(SettingsSchema, projectId === undefined ? null : `/api/settings?project=${encodeURIComponent(projectId)}`);
  const kept = useAsked(OfChatSchema, ofNew === null && hasOne ? `/api/chats/${encodeURIComponent(of)}/workflow` : null);
  if (projectId === undefined) return <p className="desk-empty" role="status">{t('desk.why.not-found')}</p>;
  return (
    <Loaded answer={settings}>{({ values: { level: ofProject, workflow, workflows } }) => {
      if (ofNew === null) return <Loaded answer={kept}>{(its) => <Laid of={of} its={its.workflow} level={its.level} library={workflows} onDone={onDone} onUse={(to) => act({ type: 'workflow', chatId: of, workflow: to })} />}</Loaded>;
      const { level, workflow: chosen } = draftOf(of);
      const its = typeof chosen === 'object' ? chosen : chosen ? workflows.find(({ id }) => id === chosen) ?? null : level ? null : workflow;
      // As the menu of the new chat keeps it: what its project has anyway is no choice.
      const asChosen = (to: Workflow | Drawn): Pick<Draft, 'level' | 'workflow'> => {
        if (typeof to === 'string') return { level: to === ofProject && !workflow ? undefined : to, workflow: undefined };
        return { level: undefined, workflow: to.id === workflow?.id ? undefined : workflows.some(({ id }) => id === to.id) ? to.id : to };
      };
      return <Laid of={of} its={its} level={level ?? ofProject} library={workflows} onDone={onDone} onUse={async (to) => writeDraft(of, (one) => ({ ...one, ...asChosen(to) }))} />;
    }}</Loaded>
  );
}

const none = '';
/** A level is no workflow, but those with goals can be drawn as one, and changed from there. Made once for the page, or each look at it would have steps of other ids. */
const drawn = ['saver', 'balanced', 'thorough'] as const;
type Drawn = (typeof drawn)[number];
const drawnNow = () => drawn.map((level) => ({ level, its: { id: newId(), name: t(`frame.levels.${level}`), ...samples[level]() } satisfies Workflow }));
interface Kept { was: Workflow | null; levels: ReturnType<typeof drawnNow>; all: (Workflow | null)[] }

/** Nothing holds before the press: an agent at work would else be told of every step on the way. Until then it stays when this is closed. */
function Laid({ of, its, level, library, onUse, onDone }: { of: string; its: Workflow | null; /** What holds where there is no workflow. */ level: Level; library: Workflow[]; onUse: (to: Workflow | Drawn) => Promise<unknown>; onDone: () => void }) {
  const [first] = useState<Kept>(() => {
    const levels = drawnNow();
    const was = its ?? levels.find((one) => one.level === level)?.its ?? null;
    return { was, levels, all: [was] };
  });
  const [laying, setLaying] = useKept<Kept | null>(`workflow of ${of}`, null);
  const { was, levels, all } = laying ?? first;
  const { trouble, attempt } = useAttempt();
  // One that is worked on goes before those that are done, then the last one.
  const goalId = useLists().goals.filter((one) => one.leadChatId === of && one.state !== 'dropped').toSorted((one, other) => Number(one.state === 'done') - Number(other.state === 'done') || other.startedAt - one.startedAt)[0]?.id ?? null;
  const goal = useGoalPage(goalId).value ?? undefined;
  const shown = all.at(-1)!;
  const keep = async (to: Workflow | null): Promise<boolean> => {
    if (to && !WorkflowSchema.safeParse(to).success) return false;
    if (asText(to) !== asText(shown)) setLaying({ was, levels, all: [...all.slice(-49), to] });
    return true;
  };
  const others = [...library, ...levels.map((one) => one.its)];
  const own = [was, shown].find((one) => one && !others.some(({ id }) => id === one.id));
  const choices = own ? [own, ...others] : others;
  const use = async () => {
    const as = (one: Workflow) => asText(one) === asText(shown);
    // As it is drawn it is the level itself. What was changed is another workflow than the one it came from.
    const to = levels.find((one) => as(one.its))?.level ?? (library.some(as) ? shown! : { ...WorkflowSchema.parse(shown), id: newId() });
    if (!(await attempt(() => onUse(to)))) return;
    setLaying(null);
    onDone();
  };
  return (
    <>
      <Part>
        <Choose
          name={t('settings.flow.one')} value={shown?.id ?? none}
          options={[...(was ? [] : [{ value: none, label: t(`frame.levels.${level}`) }]), ...choices.map((one) => ({ value: one.id, label: one.name, ...(one === own && { about: t('box.ofThisChat') }) }))]}
          onPick={(id) => void keep(choices.find((one) => one.id === id) ?? null)}
        />
        <div className="leaf-acts">
          <Button kind="bare" icon={Undo2} label={t('list.undo')} off={all.length === 1} onPress={() => setLaying({ was, levels, all: all.slice(0, -1) })} />
          <Button kind="main" label={t('settings.flow.useForChat')} off={!shown || asText(shown) === asText(was)} onPress={use} />
        </div>
      </Part>
      {shown && <Laying key={shown.id} its={shown} goal={goal} keep={keep} />}
      {trouble}
    </>
  );
}
