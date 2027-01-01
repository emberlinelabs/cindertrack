import { Plus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { newId } from '../../protocol/ids.ts';
import type { Agent } from '../../protocol/services.ts';
import { mostAgents, type Builder, type Workflow } from '../../protocol/workflows.ts';
import { goUp } from '../frame/place.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { number, t } from '../words/words.ts';
import { useAgents, useSettings, type SettingsHere } from './ask.ts';
import { Part, useScope } from './pieces.tsx';
import { Card, type Face } from './workflow-card.tsx';
import { buildIcon, checks, icons, Parts, planIcon, useRoom } from './workflow-page.tsx';
import { NamedPick } from './workflow-step.tsx';
import { freeName, plannedWith } from './workflow-tree.ts';
import './workflow.css';

/** "Plan and delegate" before it is anybody's: it can be used only once each of its agents has a model the person chose. `namesTaken`: names it cannot have. */
export function PlanSetup({ here, namesTaken }: { here: SettingsHere; namesTaken: (workflows: Workflow[]) => string[] }) {
  const library = useSettings(null);
  const [scope] = useScope();
  const project = useLists().projects.find(({ id }) => id === scope)?.name;
  const { agents = [] } = useAgents().value ?? {};
  const [plan, setPlan] = useState<Builder | null>(null);
  const [builders, setBuilders] = useState<(Builder | null)[]>([null]);
  /** Undefined: whoever planned is the only one who looks at it. */
  const [review, setReview] = useState<Builder | null | undefined>(undefined);
  const missing = [plan, ...builders, review].filter((one) => one === null).length;
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { top.current!.scrollIntoView?.({ block: 'nearest' }); }, []);

  const leave = () => goUp({ view: 'settings', page: 'work' });
  const take = async () => {
    // A new id each time: the core uses one that comes back under its old id again wherever it was used before.
    const its: Workflow = { id: newId(), name: '', planned: true, ...plannedWith(plan!, builders.filter((one) => one !== null), review ?? null) };
    const isKept = await library.change(({ workflows }) => {
      its.name = freeName(t('settings.flow.planned'), namesTaken(workflows));
      return { set: { workflows: [...workflows, its] } };
    });
    if (isKept && await here.change({ set: { workflow: its } })) leave();
  };
  /** What was pressed is gone with the press or has moved on, so the focus goes to what came in its place. */
  const then = (change: () => void, next: string) => {
    flushSync(change);
    [...top.current!.querySelectorAll<HTMLElement>(next)].at(-1)?.focus();
  };
  return (
    <div ref={top} className="plan-setup">
      <Part name={t('settings.flow.planned')}>
        <Flow
          plan={plan} builders={builders} review={review} agents={agents} onPlan={setPlan} onBuilders={setBuilders} onReview={setReview}
          onAdd={() => then(() => setBuilders([...builders, null]), '.plan-build .model-pick')}
          onRemove={(at) => then(() => setBuilders(builders.toSpliced(at, 1)), '.plan-build > .plan-more button')}
          onTurnReview={(to) => then(() => setReview(to), to === null ? '.model-pick' : '.plan-more button')}
        />
        <div className="leaf-acts">
          <p className="leaf-words" role="status">{missing > 0 && t('settings.flow.toChoose', { count: missing })}</p>
          <Button kind="bare" label={t('desk.cancel')} onPress={leave} />
          <Button kind="main" label={project ? t('settings.flow.useHere', { project }) : t('settings.flow.use')} off={missing > 0} onPress={take} />
        </div>
      </Part>
      {library.trouble && <Notice level="trouble" onClose={library.hush}>{t('settings.notSaved', { why: library.trouble })}</Notice>}
    </div>
  );
}

/** So much room a card needs beside another one. */
const beside = 168;

/** Who does what for a goal, from the top down, and in each card the model it still wants. One who builds stands on the line like the rest; several stand beside each other while there is room, else under each other between the same two lines. */
function Flow({ plan, builders, review, agents, onPlan, onBuilders, onReview, onAdd, onRemove, onTurnReview }: {
  plan: Builder | null; builders: (Builder | null)[]; review: Builder | null | undefined; agents: Agent[];
  onPlan: (one: Builder) => void; onBuilders: (builders: (Builder | null)[]) => void; onReview: (one: Builder) => void;
  onAdd: () => void; onRemove: (at: number) => void; onTurnReview: (to: null | undefined) => void;
}) {
  const flow = useRef<HTMLOListElement>(null);
  const room = useRoom(flow);
  const isBeside = room >= builders.length * beside;
  const who = (name: string, icon: Face['icon'], one: Builder | null, onChange: (one: Builder) => void, note?: string, onGone?: () => void) => (
    <div className="workflow-drag" data-unchosen={one === null || undefined} data-goes={onGone && true}>
      <Card isStill icon={icon} name={name} by={null}>{note && <small>{note}</small>}<NamedPick of={name} agents={agents} one={one} onChange={onChange} /></Card>
      {onGone && <Button kind="bare" icon={X} hint={t('box.remove', { name })} onPress={onGone} />}
    </div>
  );
  const line = <div className="workflow-place" />;
  const more = (label: string, onPress: () => void) => <>{line}<div className="plan-more"><Button kind="bare" icon={Plus} label={label} onPress={onPress} /></div></>;
  const build = t('settings.flow.build');
  return (
    <div className="workflow" data-way="down">
      <ol ref={flow} className="workflow-steps">
        <li data-on>{who(t('settings.flow.plan'), planIcon, plan, onPlan, t('settings.flow.planDoes'))}</li>
        <li data-on className="plan-build">
          {line}
          {builders.length === 1 ? who(build, buildIcon, builders[0] ?? null, (next) => onBuilders([next])) : (
            <ol className="plan-builds" data-beside={isBeside || undefined}>
              {builders.map((one, at) => <li key={at} data-on>{line}{who(`${build} ${number(at + 1)}`, buildIcon, one, (next) => onBuilders(builders.with(at, next)), undefined, () => onRemove(at))}{line}</li>)}
            </ol>
          )}
          {builders.length < mostAgents && more(t('settings.flow.addModel'), onAdd)}
        </li>
        <li data-on>{line}<Parts planner={plan} />{review === undefined && more(t('settings.flow.addReview'), () => onTurnReview(null))}</li>
        {review !== undefined && <li data-on>{line}{who(t('settings.flow.does.read'), checks.read, review, onReview, t('settings.flow.reviewDoes'), () => onTurnReview(undefined))}</li>}
        <li data-on>{line}<div className="workflow-drag"><Card isStill icon={icons.land} name={t('settings.flow.kind.land')} by={null}><small>{t('settings.flow.testsFirst')}</small></Card></div></li>
      </ol>
    </div>
  );
}
