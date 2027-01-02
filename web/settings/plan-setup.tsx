import { Plus, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { newId } from '../../protocol/ids.ts';
import type { Agent } from '../../protocol/services.ts';
import { mostAgents, type Builder, type Workflow } from '../../protocol/workflows.ts';
import { lately } from '../chat/model-sheet.tsx';
import { effortWord, nameOfChosen } from '../chat/models.ts';
import { goUp } from '../frame/place.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Logo } from '../parts/logo.tsx';
import { Notice } from '../parts/notice.tsx';
import { moment, number, t } from '../words/words.ts';
import { useAgents, useSettings, type SettingsHere } from './ask.ts';
import { Part, useScope } from './pieces.tsx';
import { Card, type Role } from './workflow-card.tsx';
import { Parts, useRoom } from './workflow-page.tsx';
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
  /** The first that still wants a model. */
  const open = builders.indexOf(null);
  const wanted = plan === null ? { of: t('settings.flow.plan'), take: setPlan }
    : open >= 0 ? { of: buildName(open, builders.length), take: (one: Builder) => setBuilders(builders.with(open, one)) }
    : review === null ? { of: t('settings.flow.does.read'), take: (one: Builder) => setReview(one) } : null;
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
        {wanted && <Lately agents={agents} of={wanted.of} onTake={(one) => (missing > 1 ? wanted.take(one) : then(() => wanted.take(one), '.leaf-acts button'))} />}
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

const buildName = (at: number, count: number): string => (count > 1 ? `${t('settings.flow.build')} ${number(at + 1)}` : t('settings.flow.build'));

/** The models the last chats ran with, a press each. `of`: who gets it. Nothing for a person without chats. */
function Lately({ agents, of, onTake }: { agents: Agent[]; of: string; onTake: (one: Builder) => void }) {
  // Not at every word of a chat: the lines stay in place under a hand.
  const { length } = useLists().chats;
  const last = useMemo(() => lately(agents, null), [agents, length]);
  if (last.length === 0) return null;
  return (
    <section className="plan-lately" aria-label={`${of}: ${t('box.lately')}`}>
      <h3>{of} <small>{t('box.lately')}</small></h3>
      {last.map(({ agent, model, effort, at }) => (
        <button key={`${agent.id} ${model.id}`} type="button" onClick={() => onTake({ adapter: agent.id, model: model.id, effort })}>
          <Logo of={agent.id} /><span><bdi>{nameOfChosen({ adapter: agent.id, model: model.id }, agents)}</bdi></span><small>{effort !== null && effortWord(effort)}</small><small>{moment(at)}</small>
        </button>
      ))}
    </section>
  );
}

/** So much room a card needs beside another one. */
const beside = 208;
/** So much all of it needs to lie from the start to the end. */
const inRow = 600;

/** The lines from one card to those of the others, each as tall as its neighbours. `isMeeting`: back to one. */
const Fan = ({ to, isMeeting }: { to: (Builder | null)[]; isMeeting?: boolean }) => (
  <svg className="plan-fan" data-meets={isMeeting} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    {to.map((one, at) => { const y = ((at + 0.5) / to.length) * 100; return <path key={at} data-unchosen={(!isMeeting && one === null) || undefined} d={isMeeting ? `M0 ${y}C50 ${y} 50 50 100 50` : `M0 50C50 50 50 ${y} 100 ${y}`} />; })}
  </svg>
);

/**
 * Who does what for a goal, and in each card the model it still wants. With room it lies from the start to the end: who plans, a line to each who builds,
 * and back to who planned. Else from the top down: one who builds stands on the line like the rest; several stand beside each other while there is room, else under each other between the same two lines.
 */
function Flow({ plan, builders, review, agents, onPlan, onBuilders, onReview, onAdd, onRemove, onTurnReview }: {
  plan: Builder | null; builders: (Builder | null)[]; review: Builder | null | undefined; agents: Agent[];
  onPlan: (one: Builder) => void; onBuilders: (builders: (Builder | null)[]) => void; onReview: (one: Builder) => void;
  onAdd: () => void; onRemove: (at: number) => void; onTurnReview: (to: null | undefined) => void;
}) {
  const flow = useRef<HTMLOListElement>(null);
  const room = useRoom(flow);
  const isBeside = room >= builders.length * beside;
  const who = (name: string, of: Role, one: Builder | null, onChange: (one: Builder) => void, note?: string, onGone?: () => void) => (
    <div className="workflow-drag" data-unchosen={one === null || undefined} data-goes={onGone && true}>
      <Card isStill of={of} name={name} by={null} note={note}><NamedPick opens of={name} agents={agents} one={one} onChange={onChange} /></Card>
      {onGone && <Button kind="bare" icon={X} hint={t('box.remove', { name })} onPress={onGone} />}
    </div>
  );
  const line = <div className="workflow-place" />;
  const more = (label: string, onPress: () => void) => <>{line}<div className="plan-more"><Button kind="bare" icon={Plus} label={label} onPress={onPress} /></div></>;
  const build = t('settings.flow.build');
  const reads = review !== undefined && who(t('settings.flow.does.read'), 'read', review, onReview, t('settings.flow.reviewDoes'), () => onTurnReview(undefined));
  const lands = <div className="workflow-drag"><Card isStill of="land" name={t('settings.flow.kind.land')} by={null} note={t('settings.flow.testsFirst')} /></div>;
  if (room >= inRow) {
    return (
      <div className="workflow" data-way="row">
        <ol ref={flow} className="workflow-steps plan-row">
          <li data-on className="plan-first">{who(t('settings.flow.plan'), 'plan', plan, onPlan, t('settings.flow.planDoes'))}</li>
          <li data-on className="plan-build">
            <div className="plan-between">
              <Fan to={builders} />
              <ol className="plan-lanes">
                {builders.map((one, at) => <li key={at} data-on>{who(buildName(at, builders.length), 'build', one, (next) => onBuilders(builders.with(at, next)), builders.length === 1 ? t('settings.flow.buildDoes') : undefined, builders.length > 1 ? () => onRemove(at) : undefined)}</li>)}
              </ol>
              <Fan to={builders} isMeeting />
            </div>
            {builders.length < mostAgents && <div className="plan-more"><Button kind="bare" icon={Plus} label={t('settings.flow.addModel')} onPress={onAdd} /></div>}
          </li>
          <li data-on className="plan-parts"><p className="plan-back"><span>{t('settings.flow.partsBack')}</span></p><Parts planner={plan} /></li>
          <li data-on className="plan-last">
            {reads ? <>{line}{reads}</> : more(t('settings.flow.addReview'), () => onTurnReview(null))}
            {line}{lands}
          </li>
        </ol>
      </div>
    );
  }
  return (
    <div className="workflow" data-way="down">
      <ol ref={flow} className="workflow-steps">
        <li data-on>{who(t('settings.flow.plan'), 'plan', plan, onPlan, t('settings.flow.planDoes'))}</li>
        <li data-on className="plan-build">
          {builders.length < mostAgents && more(t('settings.flow.addModel'), onAdd)}
          {line}
          {builders.length === 1 ? who(build, 'build', builders[0] ?? null, (next) => onBuilders([next]), t('settings.flow.buildDoes')) : (
            <ol className="plan-builds" data-beside={isBeside || undefined}>
              {builders.map((one, at) => <li key={at} data-on>{line}{who(buildName(at, builders.length), 'build', one, (next) => onBuilders(builders.with(at, next)), undefined, () => onRemove(at))}{line}</li>)}
            </ol>
          )}
        </li>
        <li data-on>{line}<Parts planner={plan} />{review === undefined && more(t('settings.flow.addReview'), () => onTurnReview(null))}</li>
        {reads && <li data-on>{line}{reads}</li>}
        <li data-on>{line}{lands}</li>
      </ol>
    </div>
  );
}
