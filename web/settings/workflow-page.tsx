import { Bot, Bug, Ellipsis, Eye, GitMerge, Gauge, Hammer, ListChecks, MessageCircleQuestion, Plus, Split, Terminal, Undo2, Users, ZoomIn, ZoomOut, type LucideIcon } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactNode, type RefObject } from 'react';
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
import { Builders, Card, Shows, Worker, type Face } from './workflow-card.tsx';
import { BuildSettings, landsAs, StepSettings, whenSays, WorkSettings, type Laid } from './workflow-step.tsx';
import { copyOf, fits, freeName, isFixed, main, move, newStep, next, put, take, trialsOf, whereIs, type Kind, type Spot } from './workflow-tree.ts';
import './workflow.css';

/** One workflow of the person's own. Each change is kept at once, and holds wherever it is used, but not in chats that have begun. */

export const icons: Record<Kind | 'work', LucideIcon> = { work: Bot, run: Terminal, measure: Gauge, check: Users, ask: MessageCircleQuestion, branch: Split, land: GitMerge };
export const [planIcon, buildIcon] = [ListChecks, Hammer];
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
/** From here on the ways have room beside each other; under it they hang under each other, as on a phone. */
export const across = 620;
const zooms = { least: 0.4, plain: 1, most: 1.2, step: 0.1, /** Smaller than this nobody reads the cards, so it goes there only when asked. */ read: 0.85 };

/** How wide it is, and whether the steps stand in a row. */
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

function Laying({ its, keep }: { its: Workflow; keep: (to: Workflow) => Promise<boolean> }) {
  const trials = trialsOf(its);
  const [trialId, setTrial] = useState('small');
  const trial = trials.find(({ id }) => id === trialId) ?? trials[0]!;
  const taken = wayThrough(its, trial.facts);
  const [held, setHeld] = useState<Held | null>(null);
  const [chosen, setChosen] = useState(work);
  const added = useRef<string | null>(null);
  const flow = useRef<HTMLDivElement>(null);
  const room = useRoom(flow);
  const isAcross = room >= across;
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
    if (!isAcross && whereIs(its, id)?.list !== spot.list) added.current = id;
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
    if (isAcross) show(work);
    void keep(take(its, id));
  };
  const name = ({ name: one }: (typeof trials)[number]) => (typeof one === 'string' ? t(`settings.flow.tried.${one}`) : 'files' in one ? t('settings.flow.when.files', one) : one.command);
  // The tests of the project count along where the way asks for them by itself.
  // Where others write the code, that and the look at their parts are steps that every change goes through.
  const first = its.builders ? 3 : 1;
  const all = allSteps(its.steps).filter(({ kind }) => kind !== 'branch').length + first + Number(taken.checks.some(({ id }) => whereIs(its, id) === null));
  const [others, asks] = [taken.checks.filter(({ kind }) => kind === 'check').length + (its.builders?.length ?? 0),taken.checks.filter(({ kind }) => kind === 'ask').length];
  const hand: Hand = { its, keep, taken, held, drags, drop: (spot) => { if (held) void drop(held, spot); setHeld(null); }, add, goes, remove, chosen: isAcross ? shownFor : null, choose: setChosen };
  return (
    <div ref={flow} className="workflow" data-way={isAcross ? 'across' : 'down'}>
      <Shelf its={its} drags={drags} onAdd={(offer) => add(offer, { list: main, at: its.steps.length - 1 })} />
      <Sheet
        room={isAcross ? room : null}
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
      {isAcross && <Panel key={shownFor} hand={hand} step={open} isBuild={shownFor === build} />}
    </div>
  );
}

/** The flow, as large as whoever looks at it wants, under the line that says which way it is looked at (`head`). `room` null: its steps stand under each other, and nothing is made smaller. */
function Sheet({ room, head, children }: { room: number | null; head: ReactNode; children: ReactNode }) {
  const [asked, setAsked] = useState<number | null>(null);
  const [whole, setWhole] = useState(0);
  const sheet = useRef<HTMLDivElement>(null);
  const inside = (least: number) => Math.min(zooms.plain, Math.max(least, Math.floor(((room ?? 0) / (whole || 1)) * 20) / 20));
  const zoom = room === null ? 1 : (asked ?? (whole ? inside(zooms.read) : 1));
  // What it needs at its full size: each change of a step may be another width.
  useLayoutEffect(() => {
    if (room === null) return;
    const steps = sheet.current!.firstElementChild!.getBoundingClientRect().width / zoom;
    setWhole(Math.ceil((steps + 2 * (parseFloat(getComputedStyle(sheet.current!).paddingInlineStart) || 0)) / 8) * 8);
  });
  const by = (step: number) => setAsked(Math.min(zooms.most, Math.max(zooms.least, Math.round((zoom + step) * 100) / 100)));
  return (
    <>
      <section className="workflow-trial">
        {head}
        {room !== null && (
          <div className="workflow-zoom" role="group" aria-label={t('chat.zoom')}>
            <Button kind="bare" icon={ZoomOut} hint={t('ask.further')} off={zoom <= zooms.least} onPress={() => by(-zooms.step)} />
            <Button kind="bare" label={t('ask.whole')} onPress={() => setAsked(inside(zooms.least))} />
            <Button kind="bare" icon={ZoomIn} hint={t('ask.nearer')} off={zoom >= zooms.most} onPress={() => by(zooms.step)} />
          </div>
        )}
      </section>
      <div className="workflow-rolls"><div ref={sheet} className="workflow-sheet" style={{ zoom, '--zoom': zoom } as CSSProperties}>{children}</div></div>
    </>
  );
}

interface Hand extends Laid {
  taken: Taken;
  held: Held | null;
  drags(what: Held): object;
  drop(spot: Spot): void;
  add(offer: Offer, spot: Spot): Promise<boolean>;
  goes(id: string, spot: Spot): Promise<boolean>;
  remove(id: string): void;
  /** Whose settings stand under the flow; null: each step opens its own over the page. */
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
    return <button key={label} type="button" className="workflow-chip" disabled={isFull(offer.kind)} onClick={() => onAdd(offer)} {...drags(offer)}><Icon /><bdi>{label}</bdi></button>;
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

/** Where the settings stand under the flow a press shows them there; else it opens them over the page. */
function Opens({ hand, id, name, face, children }: { hand: Hand; id: string; name: string; face: Face; children: (close: () => void) => ReactNode }) {
  if (hand.chosen !== null) return <Card {...face} isOpen={hand.chosen === id} onPress={() => hand.choose(id)} />;
  return <Over kind="dialog" name={name} focus="by-key" button={<Card {...face} />}>{(close) => <div className="workflow-set">{children(close)}</div>}</Over>;
}

function Work({ hand }: { hand: Hand }) {
  const { agent, builders, uses } = hand.its;
  const name = t(builders ? 'settings.flow.plan' : 'settings.flow.kind.work');
  const face: Face = { icon: builders ? planIcon : icons.work, name, by: null, uses, children: <Worker agent={agent} agents={useAgents().value?.agents ?? []} /> };
  return <div className="workflow-drag"><Opens hand={hand} id={work} name={name} face={face}>{() => <WorkSettings hand={hand} />}</Opens></div>;
}

function Build({ hand }: { hand: Hand }) {
  const name = t('settings.flow.build');
  const face: Face = { icon: buildIcon, name, by: null, children: <Builders builders={hand.its.builders!} agents={useAgents().value?.agents ?? []} /> };
  return <div className="workflow-drag"><Opens hand={hand} id={build} name={name} face={face}>{() => <BuildSettings hand={hand} />}</Opens></div>;
}

/** What whoever planned does once the others have written their parts. Nothing is set here: it goes with planning. */
export function Parts({ planner }: { planner: StepAgent | null }) {
  const { agents = [] } = useAgents().value ?? {};
  return <div className="workflow-drag"><Card isStill icon={checks.read} name={t('settings.flow.parts')} by={null}>{planner ? <Worker agent={planner} agents={agents} /> : <span>{t('settings.flow.partsBy')}</span>}</Card></div>;
}

export const checks = { read: Eye, try: Bug };
function OneStep({ hand, step, isFixed: stays }: { hand: Hand; step: Step; isFixed: boolean }) {
  const { agents = [], presets = [] } = useAgents().value ?? {};
  const fails = 'fails' in step && step;
  const face: Face = {
    ...(step.kind === 'check' ? { icon: checks[step.does], name: t(`settings.flow.does.${step.does}`), uses: step.uses, wants: showsPictures(step) && t('settings.flow.pictures') } : { icon: icons[step.kind], name: t(`settings.flow.kind.${step.kind}`) }),
    by: byWhom(step),
    ...(fails && { more: fails.fails === 'back' ? t('settings.flow.fails.said', { count: fails.times }) : t(`settings.flow.fails.${fails.fails === 'on' ? 'saidOn' : 'saidAsk'}`), tries: hand.chosen !== null && fails.fails === 'back' ? fails.times : undefined }),
    children: step.kind !== 'branch' && <Shows step={step} agents={agents} presets={presets} />,
  };
  return (
    <div className="workflow-drag" {...(stays ? {} : hand.drags({ step }))}>
      <Opens hand={hand} id={step.id} name={t(`settings.flow.kind.${step.kind}`)} face={face}>
        {(close) => <><StepSettings hand={hand} step={step} />{!stays && <Moves hand={hand} step={step} onRemove={() => { close(); hand.remove(step.id); }} />}</>}
      </Opens>
    </div>
  );
}

/** The settings of what is chosen, under the flow, so that nothing of it is covered. `step` undefined: whoever works, or those who write the code for them (`isBuild`). */
function Panel({ hand, step, isBuild }: { hand: Hand; step: Step | undefined; isBuild: boolean }) {
  const isPlan = !step && !isBuild && hand.its.builders !== undefined;
  const Icon = isBuild ? buildIcon : isPlan ? planIcon : icons[step?.kind ?? work];
  const by = step && byWhom(step);
  const name = t(isBuild ? 'settings.flow.build' : isPlan ? 'settings.flow.plan' : `settings.flow.kind.${step?.kind ?? work}`);
  return (
    <section className="workflow-panel" aria-label={name}>
      <header><Icon /><h2>{name}</h2>{by && <small data-by={by}>{t(`settings.flow.by.${by}`)}</small>}{step && !isFixed(hand.its, step.id) && <Moves hand={hand} step={step} onRemove={() => hand.remove(step.id)} />}</header>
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

/** How a line looks over and under the way that hangs on it: `on` in ink, `quiet`, or `none`. */
const lineAt = (at: number, last: number, on: number): string => {
  const look = (isThere: boolean, isOn: boolean) => (!isThere ? 'none' : isOn ? 'on' : 'quiet');
  return `${look(at > 0 && at <= last, at <= on)} ${look(at < last, at < on)}`;
};

/** The ways of a branch, under each other. Those that do not land come together again. */
function Cases({ hand, step }: { hand: Hand; step: Extract<Step, { kind: 'branch' }> }) {
  const { taken, chosen, choose } = hand;
  const { cases } = step;
  const on = cases.findIndex(({ id }) => taken.cases.includes(id));
  const back = cases.findLastIndex((one) => !ends(one.steps));
  const isBack = on >= 0 && !hasLanded(cases[on]!, taken) && taken.decides === null;
  return (
    <div className="workflow-cases" data-on={on >= 0 || undefined} data-turns={on > 0 || undefined}>
      {cases.map((one, at) => {
        const words = <>{one.when && <small>{t(at === 0 ? 'settings.flow.when.if' : 'settings.flow.when.else')} </small>}<bdi>{one.when && one.when.kind !== 'command' ? lowerFirst(whenSays(one.when)) : whenSays(one.when)}</bdi></>;
        return (
          <section key={one.id} data-on={at === on || undefined} data-parts={lineAt(at, cases.length - 1, on)} data-meets={lineAt(at, back, isBack ? on : -1)} aria-label={whenSays(one.when)}>
            <h3>{chosen === null ? <span className="workflow-when">{words}</span> : <button type="button" className="workflow-when" onClick={() => choose(step.id)}>{words}</button>}</h3>
            <Steps hand={hand} list={one.id} steps={one.steps} isOn={at === on} />
          </section>
        );
      })}
      {back >= 0 && <i className="workflow-bar" data-turns={back > 0 || undefined} />}
      {isBack && <i className="workflow-bar" data-on data-turns={on > 0 || undefined} />}
    </div>
  );
}
