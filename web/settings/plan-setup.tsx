import { Plus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { newId } from '../../protocol/ids.ts';
import type { Builder, Workflow } from '../../protocol/workflows.ts';
import { goUp } from '../frame/place.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';
import { useAgents, useSettings, type SettingsHere } from './ask.ts';
import { Line, Part, useScope } from './pieces.tsx';
import { Builders, Card, type Face } from './workflow-card.tsx';
import { across, buildIcon, checks, icons, Parts, planIcon, useRoom } from './workflow-page.tsx';
import { BuilderLines, NamedPick } from './workflow-step.tsx';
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
  useEffect(() => top.current!.scrollIntoView?.({ block: 'nearest' }), []);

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
  /** What was pressed is gone with the press, so the focus goes on to what came in its place. */
  const turnReview = (to: null | undefined) => {
    flushSync(() => setReview(to));
    [...top.current!.querySelectorAll<HTMLElement>(to === null ? '.model-pick' : 'button.workflow-card')].at(-1)?.focus();
  };
  const reviews = t('settings.flow.does.read');
  return (
    <div ref={top} className="plan-setup">
      <Part name={t('settings.flow.planned')}>
        <Flow plan={plan} builders={builders} review={review} agents={agents} onReview={() => turnReview(null)} />
        <Line name={t('settings.flow.plan')} note={t('settings.flow.planDoes')}><NamedPick of={t('settings.flow.plan')} agents={agents} one={plan} onChange={setPlan} /></Line>
        <BuilderLines builders={builders} onChange={setBuilders} />
        {review !== undefined && (
          <Line name={reviews} note={t('settings.flow.reviewDoes')}>
            <NamedPick of={reviews} agents={agents} one={review} onChange={setReview} />
            <Button kind="bare" icon={X} hint={t('box.remove', { name: reviews })} onPress={() => turnReview(undefined)} />
          </Line>
        )}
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

/** The way a goal will take, as its page draws it. What has no model yet stands out from the rest by its frame. */
function Flow({ plan, builders, review, agents, onReview }: { plan: Builder | null; builders: (Builder | null)[]; review: Builder | null | undefined; agents: Parameters<typeof Builders>[0]['agents']; onReview: () => void }) {
  const flow = useRef<HTMLDivElement>(null);
  const isAcross = useRoom(flow) >= across;
  const who = (name: string, icon: Face['icon'], some: (Builder | null)[]) => (
    <div className="workflow-drag" data-unchosen={some.includes(null) || undefined}><Card isStill icon={icon} name={name} by={null}><Builders builders={some} agents={agents} /></Card></div>
  );
  const line = <div className="workflow-place" />;
  return (
    <div ref={flow} className="workflow" data-way={isAcross ? 'across' : 'down'}>
      <div className="workflow-rolls">
        <div className="workflow-sheet">
          <ol className="workflow-steps">
            <li data-on>{who(t('settings.flow.plan'), planIcon, [plan])}</li>
            <li data-on>{line}{who(t('settings.flow.build'), buildIcon, builders)}</li>
            <li data-on>{line}<Parts planner={plan} /></li>
            <li data-on>{line}<div className="workflow-drag"><Card isStill icon={icons.run} name={t('settings.flow.does.run')} by="app" /></div></li>
            <li data-on={review !== undefined || undefined}>
              {line}
              {review === undefined ? <div className="workflow-drag"><Card icon={Plus} name={t('settings.flow.addReview')} by={null} onPress={onReview} /></div> : who(t('settings.flow.does.read'), checks.read, [review])}
            </li>
            <li data-on>{line}<div className="workflow-drag"><Card isStill icon={icons.land} name={t('settings.flow.kind.land')} by={null} /></div></li>
          </ol>
        </div>
      </div>
    </div>
  );
}
