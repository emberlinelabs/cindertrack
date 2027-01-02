import { Ellipsis, Plus, Undo2, ZoomIn, ZoomOut } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactNode, type RefObject } from 'react';
import type { Goal } from '../../protocol/goals.ts';
import { agentsIn } from '../../protocol/services.ts';
import { wayThrough, type Taken } from '../../protocol/way-through.ts';
import { allSteps, ends, showsPictures, WorkflowSchema, type Case, type Step, type StepAgent, type Workflow } from '../../protocol/workflows.ts';
import { goUp } from '../frame/place.ts';
import { tell } from '../list/way-back.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { glideFrom } from '../parts/glide.ts';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { Over } from '../parts/over.tsx';
import { facts, lowerFirst, t, upperFirst } from '../words/words.ts';
import { useAgents, useSettings } from './ask.ts';
import { Inner, Missing, open } from './desk/shared.tsx';
import { Part, TextLine, Troubles, useScope } from './pieces.tsx';
import { Builders, Card, icons, Shows, Sign, Worker, type Face } from './workflow-card.tsx';
import { Backs, failuresOf, GoalCosts, Seen, SeenList, Took, wayOf, type Back } from './workflow-goal.tsx';
import { BuildSettings, landsAs, StepSettings, whenSays, WorkSettings, type Laid } from './workflow-step.tsx';
import { copyOf, fits, freeName, isFixed, main, move, newStep, next, put, take, trialsOf, whereIs, type Kind, type Spot } from './workflow-tree.ts';
import './workflow.css';

/** One workflow of the person's own. Each change is kept at once, and holds wherever it is used, but not in chats that have begun. */

const kinds: Kind[] = ['run', 'measure', 'check', 'ask', 'branch', 'land'];
/** So many presets lie ready to be dragged; the others are a press away. */
const lying = 4;

/** A new step. `who`: the preset that does it. */
type Offer = { kind: Kind; who?: string };
/** What is dragged: a step that stands already, or a new one. */
type Held = { step: Step } | Offer;
const dragged = 'application/x-cindertrack-step';

const byWhom = (step: Step): 'app' | 'agent' | 'you' | 'alone' | null =>
  step.kind === 'run' || step.kind === 'measure' ? 'app' : step.kind === 'check' ? 'agent' : step.kind === 'branch' ? null : step.kind === 'land' && step.how === 'alone' ? 'alone' : 'you';

export function WorkflowPage({ id }: { id: string }) {
  const library = useSettings(null);
  const [scope] = useScope();
  const here = useSettings(scope);
  const { projects } = useLists();
  const its = library.answer?.values.workflows.find((one) => one.id === id);
  // What was changed is there at once, and what the core has kept takes its place.
  const [mine, setMine] = useState<Workflow | null>(null);
  const [before, setBefore] = useState<Workflow[]>([]);
  /** So many changes the core has not answered yet: until the last of them its answer is older than what stands here. */
  const underWay = useRef(0);
  useEffect(() => { if (underWay.current === 0) setMine(null); }, [its]);
  const back = t('settings.work.name');
  if (!library.answer || !its) return library.answer || library.error ? <Missing page="work" back={back} name={t('settings.flow.one')} /> : <Inner page="work" back={back} name=""><Troubles settings={library} /></Inner>;
  const shown = mine ?? its;

  const write = async (to: Workflow): Promise<boolean> => {
    setMine(to);
    underWay.current++;
    const isKept = await library.change(({ workflows }) => ({ set: { workflows: workflows.map((one) => (one.id === id ? to : one)) } }));
    if (--underWay.current === 0) setMine(null);
    return isKept;
  };
  const keep = (to: Workflow): Promise<boolean> => {
    if (to === shown) return Promise.resolve(true);
    setBefore((all) => [...all.slice(-49), shown]);
    return write(to);
  };
  const undo = async () => {
    const last = before.at(-1)!;
    setBefore((all) => all.slice(0, -1));
    if (!(await write(last))) setBefore((all) => [...all, last]);
  };
  const { workflows: all } = library.answer.values;
  const faultOfName = (name: string) => {
    if (!WorkflowSchema.shape.name.safeParse(name).success) return t('settings.flow.nameWrong');
    return all.some((one) => one.id !== id && one.name.toLowerCase() === name.toLowerCase()) ? `${upperFirst(t('desk.why.exists'))}.` : undefined;
  };
  const copy = async () => {
    const other = copyOf(shown, freeName(shown.name, all.map(({ name }) => name)));
    if (await library.change(({ workflows }) => ({ set: { workflows: [...workflows, other] } }))) open('work', other.id);
  };
  const remove = async () => {
    if (!(await library.change(({ workflows }) => ({ set: { workflows: workflows.filter((one) => one.id !== id) } })))) return;
    goUp({ view: 'settings', page: 'work' });
    tell(() => t('desk.gone', { name: shown.name }), async () => void (await library.change(({ workflows }) => ({ set: { workflows: [...workflows, shown] } }))));
  };
  const isUsed = here.answer?.values.workflow?.id === id;
  const project = projects.find((one) => one.id === scope)?.name;
  return (
    <Inner page="work" back={back} name={shown.name} note={t('settings.flow.note')}>
      <Part>
        <TextLine label={t('desk.field.name')} value={shown.name} faultOf={faultOfName} onKeep={(name) => keep({ ...shown, name })} />
        <div className="leaf-acts">
          <Button kind="bare" icon={Undo2} label={t('list.undo')} off={before.length === 0} onPress={undo} />
          <Menu button={<Button kind="bare" icon={Ellipsis} hint={t('settings.more')} />} items={[{ label: t('file.duplicate'), onPress: copy }, { label: t('desk.commands.remove', { name: shown.name }), about: t('settings.flow.removeNote'), danger: true, onPress: remove }]} />
          {isUsed ? <p className="leaf-words" role="status">{t('look.taken')}</p>
            : <Button kind="main" label={project ? t('settings.flow.useHere', { project }) : t('settings.flow.use')} off={!here.answer} onPress={async () => void (await here.change({ set: { workflow: shown } }))} />}
        </div>
      </Part>
      <Laying key={id} its={shown} keep={keep} />
      {[library, here].map((one, at) => one.moved === 'delegation' && <Notice key={at} level="info" onClose={one.hush}>{t('settings.work.moved.delegation')}</Notice>)}
      <Troubles settings={library.trouble ? library : here} />
    </Inner>
  );
}

/** What the settings are open for: whoever works, those who write the code for them, or a step by its id. */
const work = 'work';
const build = 'build';
/** From here on the ways of a branch have room beside each other; under it they hang under each other, as on a phone. */
const wide = 620;
const zooms = { least: 0.4, plain: 1, most: 1.2, step: 0.1, /** Smaller than this nobody reads the cards, so it goes there only when asked. */ read: 0.85 };

/** How wide it is. */
export function useRoom(of: RefObject<HTMLElement | null>): number {
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const element = of.current!;
    const look = () => setRoom(element.clientWidth);
    const watcher = new ResizeObserver(look);
    watcher.observe(element);
    look();
    return () => watcher.disconnect();
  }, [of]);
  return room;
}

/** Steps that get another place glide there. Those within a branch go along with it, and glide only by what they moved in it. */
function useStepsGlide(flow: RefObject<HTMLElement | null>): void {
  const before = useRef<{ order: string; places: Map<string, DOMRect> }>({ order: '', places: new Map() });
  useLayoutEffect(() => {
    const steps = [...flow.current!.querySelectorAll<HTMLElement>('[data-step]')];
    const order = steps.map(({ dataset }) => dataset.step).join(' ');
    const was = before.current;
    const under = steps.flatMap((step) => step.getAnimations());
    // The core says the same again a moment later: what is under way goes on, and its place is known.
    if (order === was.order && under.length > 0) return;
    for (const one of under) one.cancel();
    const origin = flow.current!.getBoundingClientRect();
    const places = new Map(steps.map((step) => { const { x, y } = step.getBoundingClientRect(); return [step.dataset.step!, new DOMRect(x - origin.x, y - origin.y)]; }));
    before.current = { order, places };
    if (order === was.order || flow.current!.querySelector('.workflow-steps :focus-visible')) return;
    const by = (id: string | undefined) => { const [old, now] = [was.places.get(id ?? ''), places.get(id ?? '')]; return old && now ? { x: old.x - now.x, y: old.y - now.y } : { x: 0, y: 0 }; };
    for (const step of steps) {
      const [own, along] = [by(step.dataset.step), by(step.parentElement!.closest<HTMLElement>('[data-step]')?.dataset.step)];
      const zoom = Number(step.closest<HTMLElement>('.workflow-sheet')?.style.zoom) || 1;
      glideFrom(step, (own.y - along.y) / zoom, (own.x - along.x) / zoom);
    }
  });
}

/** `goal`: one that goes this way; then it is looked at with that first, and each step says what came of it. */
export function Laying({ its, goal, keep }: { its: Workflow; goal?: Goal | undefined; keep: (to: Workflow) => Promise<boolean> }) {
  const ofGoal = goal && wayOf(goal, its);
  const trials = [...(ofGoal ? [{ id: 'goal', name: 'goal' as const, facts: null }] : []), ...trialsOf(its)];
  const [trialId, setTrial] = useState<string | null>(null);
  const trial = trials.find(({ id }) => id === trialId) ?? trials[0]!;
  const seen = trial.id === 'goal' ? goal! : null;
  const taken = trial.facts ? wayThrough(its, trial.facts) : ofGoal!;
  const [held, setHeld] = useState<Held | null>(null);
  const [chosen, setChosen] = useState(work);
  const added = useRef<string | null>(null);
  const flow = useRef<HTMLDivElement>(null);
  const isWide = useRoom(flow) >= wide;
  useEffect(() => {
    if (!added.current) return;
    const card = flow.current!.querySelector<HTMLElement>(`[data-step="${added.current}"] .workflow-card`);
    card?.focus({ preventScroll: true });
    card?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
    added.current = null;
  });
  useStepsGlide(flow);
  const open = whereIs(its, chosen)?.step;
  const shownFor = open?.id ?? (chosen === build && its.builders ? build : work);
  const show = (id: string) => { added.current = id; setChosen(id); };
  const add = ({ kind, who }: Offer, spot: Spot) => {
    const step = newStep(kind, t('settings.flow.askFirst'));
    show(step.id);
    return keep(put(its, step.kind === 'check' && who ? { ...step, who } : step, spot));
  };
  /** In another list it is drawn anew, so its button has to get the focus again. Where it is moved from its settings those stay, and so does the focus. */
  const goes = (id: string, spot: Spot) => {
    if (!isWide && whereIs(its, id)?.list !== spot.list) added.current = id;
    return keep(move(its, id, spot));
  };
  const drop = (what: Held, spot: Spot) => ('step' in what ? goes(what.step.id, spot) : add(what, spot));
  /** The places open only after the browser has begun to drag: a page that changes under its hand ends it. */
  const drags = (what: Held) => ({
    draggable: true,
    onDragStart: (event: DragEvent) => { event.stopPropagation(); event.dataTransfer.setData(dragged, ''); event.dataTransfer.effectAllowed = 'copyMove'; setTimeout(() => setHeld(what)); },
    onDragEnd: () => setHeld(null),
  });
  const remove = (id: string) => {
    if (isWide) show(work);
    void keep(take(its, id));
  };
  const name = ({ name: one }: (typeof trials)[number]) => (one === 'goal' ? t('settings.flow.thisGoal') : typeof one === 'string' ? t(`settings.flow.tried.${one}`) : 'files' in one ? t('settings.flow.when.files', one) : one.command);
  // The tests of the project count along where the way asks for them by itself.
  // Where others write the code, that and the look at their parts are steps that every change goes through.
  const first = its.builders ? 3 : 1;
  const all = allSteps(its.steps).filter(({ kind }) => kind !== 'branch').length + first + Number(taken.checks.some(({ id }) => whereIs(its, id) === null));
  const [others, asks] = [taken.checks.filter(({ kind }) => kind === 'check').length + (its.builders?.length ?? 0),taken.checks.filter(({ kind }) => kind === 'ask').length];
  const hand: Hand = { its, seen, keep, taken, held, drags, drop: (spot) => { if (held) void drop(held, spot); setHeld(null); }, add, goes, remove, chosen: isWide ? shownFor : null, choose: setChosen };
  // Of a goal all that came back; of a mere trial only what would at the step that is open.
  const backs = allSteps(its.steps).flatMap((step): Back[] => {
    if (!('fails' in step) || step.fails !== 'back') return [];
    const count = seen && isOnWay(taken, step) ? failuresOf(seen, step, allSteps(its.steps)) : 0;
    return count > 0 ? [{ from: step.id, words: t('settings.flow.failedTimes', { count }), isDone: true }]
      : !seen && step.id === shownFor ? [{ from: step.id, words: t('settings.flow.upTo', { count: step.times }), isDone: false }] : [];
  });
  return (
    <div ref={flow} className="workflow" data-way={isWide ? 'tree' : 'down'}>
      <Shelf its={its} drags={drags} onAdd={(offer) => add(offer, { list: main, at: its.steps.length - 1 })} />
      <Sheet
        isWide={isWide}
        backs={isWide ? backs : []}
        order={allSteps(its.steps).map(({ id }) => id).join(' ')}
        head={(
          <>
            <span>{t('settings.flow.try')}</span>
            <Choice look="pills" name={t('settings.flow.try')} value={trial.id} options={trials.map((one) => ({ value: one.id, label: name(one) }))} onChange={setTrial} />
            <p role="status">{upperFirst(facts(
              t('settings.flow.sum', { done: taken.checks.length + first + 1, all }), others > 0 ? t('settings.flow.others', { count: others }) : t('settings.flow.noOthers'), asks > 0 && t('settings.flow.asks', { count: asks }),
              taken.lands && (taken.lands.how === 'alone' ? t('settings.flow.landsAlone') : taken.lands.how === null ? t('settings.flow.landsProject') : t('settings.flow.landsBy', { how: landsAs(taken.lands.how) })),
            ))}</p>
          </>
        )}
      >
        <Steps hand={hand} list={main} steps={its.steps} isOn />
      </Sheet>
      {isWide && <Panel key={shownFor} hand={hand} step={open} isBuild={shownFor === build} />}
      {seen && <GoalCosts goal={seen} />}
    </div>
  );
}

/** The flow, as large as whoever looks at it wants, under the line that says which way it is looked at (`head`). Not `isWide`: nothing is made smaller. */
function Sheet({ isWide, backs, order, head, children }: { isWide: boolean; backs: Back[]; order: string; head: ReactNode; children: ReactNode }) {
  const [asked, setAsked] = useState<number | null>(null);
  const [whole, setWhole] = useState(0);
  const sheet = useRef<HTMLDivElement>(null);
  const rolls = useRef<HTMLDivElement>(null);
  const room = useRoom(rolls);
  const inside = (least: number) => Math.min(zooms.plain, Math.max(least, Math.floor((room / (whole || 1)) * 20) / 20));
  const zoom = !isWide ? 1 : (asked ?? (whole ? inside(zooms.read) : 1));
  // What it needs at its full size: each change of a step may be another width.
  useLayoutEffect(() => {
    if (!isWide) return;
    const steps = sheet.current!.firstElementChild!.getBoundingClientRect().width / zoom;
    setWhole(Math.ceil((steps + 2 * (parseFloat(getComputedStyle(sheet.current!).paddingInlineStart) || 0)) / 8) * 8);
  });
  const by = (step: number) => setAsked(Math.min(zooms.most, Math.max(zooms.least, Math.round((zoom + step) * 100) / 100)));
  return (
    <>
      <section className="workflow-trial">
        {head}
        {isWide && (
          <div className="workflow-zoom" role="group" aria-label={t('chat.zoom')}>
            <Button kind="bare" icon={ZoomOut} hint={t('ask.further')} off={zoom <= zooms.least} onPress={() => by(-zooms.step)} />
            <Button kind="bare" label={t('ask.whole')} onPress={() => setAsked(inside(zooms.least))} />
            <Button kind="bare" icon={ZoomIn} hint={t('ask.nearer')} off={zoom >= zooms.most} onPress={() => by(zooms.step)} />
          </div>
        )}
      </section>
      <div ref={rolls} className="workflow-rolls">
        <div ref={sheet} className="workflow-sheet" style={{ zoom, '--zoom': zoom, '--backs': backs.length } as CSSProperties}>
          {children}
          {backs.length > 0 && <Backs sheet={sheet} zoom={zoom} to={work} backs={backs} order={order} />}
        </div>
      </div>
    </>
  );
}

interface Hand extends Laid {
  /** The goal whose way is looked at; null: a mere trial. */
  seen: Goal | null;
  taken: Taken;
  held: Held | null;
  drags(what: Held): object;
  drop(spot: Spot): void;
  add(offer: Offer, spot: Spot): Promise<boolean>;
  goes(id: string, spot: Spot): Promise<boolean>;
  remove(id: string): void;
  /** Whose settings stand beside the flow, or under it; null: each step opens its own over the page. */
  chosen: string | null;
  choose(id: string): void;
}

/** The presets by the names they are called by, each with how many agents it has. */
const useOffers = (): { who: string; label: string; count: number }[] => (useAgents().value?.presets ?? []).flatMap((one) => (one.slug ? [{ who: one.slug, label: `@${one.slug}`, count: agentsIn(one).length }] : []));

/** What can be laid, for a hand that drags. A press adds it too, so nobody has to. On a phone each place offers it instead. */
function Shelf({ its, drags, onAdd }: { its: Workflow; drags: Hand['drags']; onAdd: (offer: Offer) => void }) {
  const presets = useOffers();
  const isFull = (kind: Kind) => !fits(its, kind, { list: main, at: its.steps.length - 1 });
  const chip = (offer: Offer, label: string) => {
    const Icon = icons[offer.kind];
    return <button key={label} type="button" className="workflow-chip" data-of={offer.kind} disabled={isFull(offer.kind)} onClick={() => onAdd(offer)} {...drags(offer)}><Icon /><bdi>{label}</bdi></button>;
  };
  return (
    <section className="workflow-shelf" aria-label={t('settings.flow.shelf')}>
      <div>
        {kinds.filter((kind) => kind !== 'land').map((kind) => chip({ kind }, t(`settings.flow.kind.${kind}`)))}
        {presets.length > 0 && <hr />}
        {presets.slice(0, lying).map(({ who, label }) => chip({ kind: 'check', who }, label))}
        {presets.length > lying && !isFull('check') && <Menu find button={<Button kind="bare" opens label={t('settings.more')} hint={t('box.presets.name')} />} items={presets.slice(lying).map(({ who, label }) => ({ label, onPress: () => onAdd({ kind: 'check', who }) }))} />}
      </div>
      <p>{t('settings.flow.shelf')}</p>
    </section>
  );
}

function Steps({ hand, list, steps, isOn }: { hand: Hand; list: string; steps: Step[]; isOn: boolean }) {
  const { its, taken } = hand;
  const isTaken = (step: Step) => (step.kind === 'land' ? taken.lands?.id === step.id : step.kind === 'branch' ? step.cases.some(({ id }) => taken.cases.includes(id) || taken.decides?.id === id) : taken.checks.some(({ id }) => id === step.id));
  const last = steps.at(-1);
  // Where all of it was gone through, it goes on behind its last step.
  const isThrough = isOn && taken.decides === null && (last ? isTaken(last) && last.kind !== 'land' && (last.kind !== 'branch' || last.cases.some((one) => taken.cases.includes(one.id) && !hasLanded(one, taken))) : true);
  return (
    <ol className="workflow-steps">
      {list === main && <li data-on data-step={work}><Work hand={hand} /></li>}
      {list === main && its.builders && (
        <>
          <li data-on data-step={build}><div className="workflow-place" /><Build hand={hand} /></li>
          <li data-on data-step="parts"><div className="workflow-place" /><Parts planner={its.agent ?? null} /></li>
        </>
      )}
      {steps.map((step, at) => (
        <li key={step.id} data-on={isTaken(step) || undefined} data-step={step.id}>
          <Place hand={hand} spot={{ list, at }} />
          <OneStep hand={hand} step={step} isFixed={isFixed(its, step.id)} />
          {step.kind === 'branch' && <Cases hand={hand} step={step} />}
        </li>
      ))}
      {!ends(steps) && <li className="workflow-out" data-on={isThrough || undefined}><Place hand={hand} spot={{ list, at: steps.length }} /></li>}
    </ol>
  );
}
const isOnWay = ({ checks }: Taken, { id }: Step): boolean => checks.some((one) => one.id === id);
const hasLanded = (one: Case, { lands }: Taken): boolean => lands !== null && allSteps(one.steps).some(({ id }) => id === lands.id);

/** The line between two steps: something can be let go on it, or added with a press. */
function Place({ hand: { its, held, drop, add }, spot }: { hand: Hand; spot: Spot }) {
  const [isOver, setOver] = useState(false);
  const presets = useOffers();
  const offered = kinds.filter((kind) => fits(its, kind, spot));
  const isOpen = held !== null && ('step' in held ? fits(its, held.step, spot, true) : fits(its, held.kind, spot));
  if (isOpen) {
    return (
      <div className="workflow-place" data-over={isOver || undefined} onDragOver={(event) => { if (!event.dataTransfer.types.includes(dragged)) return; event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(event) => { event.preventDefault(); setOver(false); drop(spot); }}>
        <span className="put"><Plus /></span>
      </div>
    );
  }
  const items: (MenuItem | 'line')[] = [
    ...offered.map((kind) => ({ label: t(`settings.flow.kind.${kind}`), icon: icons[kind], onPress: () => void add({ kind }, spot) })), 'line',
    ...(offered.includes('check') ? presets.map(({ who, label, count }) => ({ label, icon: icons.check, fact: t('flow.agents', { count }), onPress: () => void add({ kind: 'check', who }, spot) })) : []),
  ];
  return (
    <div className="workflow-place">
      {offered.length > 0 && <Menu find={items.length > 11} button={<Button icon={Plus} hint={t('settings.flow.addHere')} />} items={items} />}
    </div>
  );
}

/** Where the settings stand beside the flow a press shows them there; else it opens them over the page. */
function Opens({ hand, id, name, face, children }: { hand: Hand; id: string; name: string; face: Face; children: (close: () => void) => ReactNode }) {
  if (hand.chosen !== null) return <Card {...face} isOpen={hand.chosen === id} onPress={() => hand.choose(id)} />;
  return <Over kind="dialog" name={name} focus="by-key" button={<Card {...face} />}>{(close) => <div className="workflow-set">{children(close)}</div>}</Over>;
}

function Work({ hand }: { hand: Hand }) {
  const { agent, builders, uses } = hand.its;
  const name = t(builders ? 'settings.flow.plan' : 'settings.flow.kind.work');
  const face: Face = { of: builders ? 'plan' : 'work', name, by: null, uses, children: <><Worker agent={agent} agents={useAgents().value?.agents ?? []} />{hand.seen && <Took goal={hand.seen} who={builders ? 'plan' : null} />}</> };
  return <div className="workflow-drag"><Opens hand={hand} id={work} name={name} face={face}>{() => <WorkSettings hand={hand} />}</Opens></div>;
}

function Build({ hand }: { hand: Hand }) {
  const name = t('settings.flow.build');
  const face: Face = { of: 'build', name, by: null, children: <><Builders builders={hand.its.builders!} agents={useAgents().value?.agents ?? []} />{hand.seen && <Took goal={hand.seen} who="build" />}</> };
  return <div className="workflow-drag"><Opens hand={hand} id={build} name={name} face={face}>{() => <BuildSettings hand={hand} />}</Opens></div>;
}

/** What whoever planned does once the others have written their parts. Nothing is set here: it goes with planning. */
export function Parts({ planner }: { planner: StepAgent | null }) {
  const { agents = [] } = useAgents().value ?? {};
  return <div className="workflow-drag"><Card isStill of="read" name={t('settings.flow.parts')} by={null} note={t('settings.flow.partsBy')}>{planner && <Worker agent={planner} agents={agents} />}</Card></div>;
}

function OneStep({ hand, step, isFixed: stays }: { hand: Hand; step: Step; isFixed: boolean }) {
  const { agents = [], presets = [] } = useAgents().value ?? {};
  const fails = 'fails' in step && step;
  const face: Face = {
    ...(step.kind === 'check' ? { of: step.does, name: t(`settings.flow.does.${step.does}`), uses: step.uses, wants: showsPictures(step) && t('settings.flow.pictures') } : { of: step.kind, name: t(`settings.flow.kind.${step.kind}`) }),
    by: byWhom(step),
    ...(fails && { more: fails.fails === 'back' ? t('settings.flow.fails.said', { count: fails.times }) : t(`settings.flow.fails.${fails.fails === 'on' ? 'saidOn' : 'saidAsk'}`), tries: hand.chosen !== null && fails.fails === 'back' ? fails.times : undefined }),
    children: step.kind !== 'branch' && <><Shows step={step} agents={agents} presets={presets} />{hand.seen && isOnWay(hand.taken, step) && <Seen goal={hand.seen} step={step} steps={allSteps(hand.its.steps)} />}</>,
  };
  return (
    <div className="workflow-drag" {...(stays ? {} : hand.drags({ step }))}>
      <Opens hand={hand} id={step.id} name={t(`settings.flow.kind.${step.kind}`)} face={face}>
        {(close) => <>{hand.seen && isOnWay(hand.taken, step) && <SeenList goal={hand.seen} step={step} steps={allSteps(hand.its.steps)} />}<StepSettings hand={hand} step={step} />{!stays && <Moves hand={hand} step={step} onRemove={() => { close(); hand.remove(step.id); }} />}</>}
      </Opens>
    </div>
  );
}

/** The settings of what is chosen, beside the flow or under it, so that nothing of it is covered. `step` undefined: whoever works, or those who write the code for them (`isBuild`). */
function Panel({ hand, step, isBuild }: { hand: Hand; step: Step | undefined; isBuild: boolean }) {
  const isPlan = !step && !isBuild && hand.its.builders !== undefined;
  const of = isBuild ? 'build' : isPlan ? 'plan' : step?.kind === 'check' ? step.does : step?.kind ?? work;
  const by = step && byWhom(step);
  const name = t(isBuild ? 'settings.flow.build' : isPlan ? 'settings.flow.plan' : `settings.flow.kind.${step?.kind ?? work}`);
  return (
    <section className="workflow-panel" aria-label={name}>
      <header data-of={of}><Sign of={of} /><h2>{name}</h2>{by && <small>{t(`settings.flow.by.${by}`)}</small>}{step && !isFixed(hand.its, step.id) && <Moves hand={hand} step={step} onRemove={() => hand.remove(step.id)} />}</header>
      {hand.seen && step && isOnWay(hand.taken, step) && <SeenList goal={hand.seen} step={step} steps={allSteps(hand.its.steps)} />}
      <div className="workflow-set">{step ? <StepSettings hand={hand} step={step} /> : isBuild ? <BuildSettings hand={hand} /> : <WorkSettings hand={hand} />}</div>
    </section>
  );
}

function Moves({ hand: { its, goes }, step, onRemove }: { hand: Hand; step: Step; onRemove: () => void }) {
  const [up, down] = [next(its, step.id, -1), next(its, step.id, 1)];
  return (
    <div className="leaf-acts">
      <Button label={t('box.up')} off={!up} onPress={async () => void (await goes(step.id, up!))} />
      <Button label={t('box.down')} off={!down} onPress={async () => void (await goes(step.id, down!))} />
      <Button kind="bare" label={t('settings.webhooks.remove')} onPress={onRemove} />
    </div>
  );
}

/** Where the line to one of so many ways turns off the middle, as shares of the width of all. */
const elbowTo = (at: number, count: number): CSSProperties => {
  const middle = (at + 0.5) / count;
  return { insetInlineStart: `${Math.min(middle, 0.5) * 100}%`, inlineSize: `${Math.abs(middle - 0.5) * 100}%` };
};
const sideOf = (at: number, count: number) => (at * 2 + 1 < count ? 'start' : at * 2 + 1 > count ? 'end' : 'middle');

/** The ways of a branch, beside each other where there is room, else under each other. Those that do not land come together again. */
function Cases({ hand, step }: { hand: Hand; step: Extract<Step, { kind: 'branch' }> }) {
  const { taken, chosen, choose } = hand;
  const { cases } = step;
  const on = cases.findIndex(({ id }) => taken.cases.includes(id));
  const back = cases.some((one) => !ends(one.steps));
  const isBack = on >= 0 && !hasLanded(cases[on]!, taken) && taken.decides === null;
  return (
    <div className="workflow-cases" data-on={on >= 0 || undefined}>
      {cases.map((one, at) => {
        const words = <>{one.when && <small>{t(at === 0 ? 'settings.flow.when.if' : 'settings.flow.when.else')} </small>}<bdi>{one.when && one.when.kind !== 'command' ? lowerFirst(whenSays(one.when)) : whenSays(one.when)}</bdi></>;
        return (
          <section key={one.id} data-on={at === on || undefined} aria-label={whenSays(one.when)}>
            <h3>{chosen === null ? <span className="workflow-when">{words}</span> : <button type="button" className="workflow-when" onClick={() => choose(step.id)}>{words}</button>}</h3>
            <Steps hand={hand} list={one.id} steps={one.steps} isOn={at === on} />
          </section>
        );
      })}
      {chosen !== null && cases.map((one, at) => (
        <Fragment key={one.id}>
          <i className="workflow-elbow" data-side={sideOf(at, cases.length)} data-on={at === on || undefined} style={elbowTo(at, cases.length)} />
          {!ends(one.steps) && <i className="workflow-elbow" data-meets data-side={sideOf(at, cases.length)} data-on={(isBack && at === on) || undefined} style={elbowTo(at, cases.length)} />}
        </Fragment>
      ))}
      {chosen === null && back && <i className="workflow-bar" />}
      {chosen === null && isBack && <i className="workflow-bar" data-on />}
    </div>
  );
}
