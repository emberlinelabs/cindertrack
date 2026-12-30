import { Bot, Ellipsis, GitMerge, Gauge, MessageCircleQuestion, Plug, Plus, Sparkles, Split, Terminal, Undo2, Users, X, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react';
import { z } from 'zod';
import { ServersSchema, SkillLineSchema } from '../../protocol/agent-files.ts';
import { mostProofPictures, SkillIdSchema } from '../../protocol/goals.ts';
import { targetOf } from '../../protocol/measured.ts';
import { wayThrough, type Taken } from '../../protocol/way-through.ts';
import { allSteps, ends, showsPictures, WorkflowSchema, type Case, type Condition, type Step, type Workflow } from '../../protocol/workflows.ts';
import { goUp } from '../frame/place.ts';
import { tell } from '../list/way-back.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { Over } from '../parts/over.tsx';
import { Switch } from '../parts/switch.tsx';
import { facts, lowerFirst, number, t, upperFirst } from '../words/words.ts';
import { useAgents, useSettings } from './ask.ts';
import { useDesk } from './desk/ask.ts';
import { Inner, Missing, open } from './desk/shared.tsx';
import { countIn, Line, Part, TextLine, Troubles, useScope, wholeFrom } from './pieces.tsx';
import { change, copyOf, fits, freeName, isFixed, large, main, move, newStep, next, put, take, trialsOf, use, usedIn, whereIs, type Kind, type Spot } from './workflow-tree.ts';
import './workflow.css';

/** One workflow of the person's own. Each change is kept at once, and holds wherever it is used, but not in chats that have begun. */

const icons: Record<Kind | 'work', LucideIcon> = { work: Bot, run: Terminal, measure: Gauge, check: Users, ask: MessageCircleQuestion, branch: Split, land: GitMerge };
const kinds: Kind[] = ['run', 'measure', 'check', 'ask', 'branch', 'land'];
/** So many skills and servers lie ready to be dragged; the others are a press away. */
const lying = 6;

/** Our own skills by the name the page of the levels gives them. */
export const usedName = (name: string): string => { const own = SkillIdSchema.safeParse(name); return own.success ? t(`settings.work.skill.${own.data}.name`) : name; };

/** What is dragged: a step that stands already, a new one, or something to be used. */
type Held = { step: Step } | { kind: Kind } | { use: string };
const dragged = 'application/x-cindertrack-step';

/** What a step does, in a few words. */
export function saysOf(step: Step): string {
  switch (step.kind) {
    case 'run': return step.command ?? t('settings.flow.does.run');
    case 'measure': return t('settings.flow.does.measure', { command: step.command, target: step.target });
    case 'check': return facts(step.who === null ? t('settings.flow.anyAgent') : `@${step.who}`, lowerFirst(t(`settings.flow.does.${step.does}`)), showsPictures(step) && lowerFirst(t('settings.flow.pictures')));
    case 'ask': return step.question;
    case 'branch': return t('settings.flow.does.branch');
    case 'land': return landsAs(step.how);
  }
}
export const landsAs = (how: Extract<Step, { kind: 'land' }>['how']): string => (how === null ? t('settings.flow.does.project') : how === 'alone' ? t('settings.flow.does.alone') : t(`settings.projects.how.${how}`));

function whenSays(when: Condition | null): string {
  if (!when) return t('settings.flow.when.otherwise');
  switch (when.kind) {
    case 'large': case 'large-or-risky': return t(`settings.flow.when.${when.kind}`, { lines: when.lines, files: when.files });
    case 'files': return t('settings.flow.when.files', { files: when.files.join(', ') });
    case 'command': return t('settings.flow.when.command', { command: when.command });
    default: return t(`settings.flow.when.${when.kind}`);
  }
}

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

function Laying({ its, keep }: { its: Workflow; keep: (to: Workflow) => Promise<boolean> }) {
  const trials = trialsOf(its);
  const [trialId, setTrial] = useState('small');
  const trial = trials.find(({ id }) => id === trialId) ?? trials[0]!;
  const taken = wayThrough(its, trial.facts);
  const [held, setHeld] = useState<Held | null>(null);
  const added = useRef<string | null>(null);
  const flow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!added.current) return;
    flow.current!.querySelector<HTMLElement>(`[data-step="${added.current}"] button`)?.focus();
    added.current = null;
  });
  const add = (kind: Kind, spot: Spot) => {
    const step = newStep(kind, t('settings.flow.askFirst'));
    added.current = step.id;
    return keep(put(its, step, spot));
  };
  /** In another list it is drawn anew, so its button has to get the focus again. */
  const goes = (id: string, spot: Spot) => {
    if (whereIs(its, id)?.list !== spot.list) added.current = id;
    return keep(move(its, id, spot));
  };
  const drop = (what: Held, spot: Spot) => ('step' in what ? goes(what.step.id, spot) : 'kind' in what ? add(what.kind, spot) : undefined);
  /** The places open only after the browser has begun to drag: a page that changes under its hand ends it. */
  const drags = (what: Held) => ({
    draggable: true,
    onDragStart: (event: DragEvent) => { event.stopPropagation(); event.dataTransfer.setData(dragged, ''); event.dataTransfer.effectAllowed = 'copyMove'; setTimeout(() => setHeld(what)); },
    onDragEnd: () => setHeld(null),
  });
  const name = ({ name: one }: (typeof trials)[number]) => (typeof one === 'string' ? t(`settings.flow.tried.${one}`) : 'files' in one ? t('settings.flow.when.files', one) : one.command);
  // The tests of the project count along where the way asks for them by itself.
  const all = allSteps(its.steps).filter(({ kind }) => kind !== 'branch').length + 1 + Number(taken.checks.some(({ id }) => whereIs(its, id) === null));
  const [others, asks] = [taken.checks.filter(({ kind }) => kind === 'check').length, taken.checks.filter(({ kind }) => kind === 'ask').length];
  const hand: Hand = { its, keep, taken, held, drags, drop: (spot) => { if (held) void drop(held, spot); setHeld(null); }, add, goes, useIt: (id) => { if (held && 'use' in held) void keep(use(its, id, held.use)); setHeld(null); } };
  return (
    <>
      <Shelf its={its} drags={drags} onAdd={(kind) => add(kind, { list: main, at: its.steps.length - 1 })} onUse={(what) => keep(use(its, null, what))} />
      <section className="workflow-trial">
        <span>{t('settings.flow.try')}</span>
        <Choice look="pills" name={t('settings.flow.try')} value={trial.id} options={trials.map((one) => ({ value: one.id, label: name(one) }))} onChange={setTrial} />
        <p role="status">{upperFirst(facts(
          t('settings.flow.sum', { done: taken.checks.length + 2, all }), others > 0 ? t('settings.flow.others', { count: others }) : t('settings.flow.noOthers'), asks > 0 && t('settings.flow.asks', { count: asks }),
          taken.lands && (taken.lands.how === 'alone' ? t('settings.flow.landsAlone') : taken.lands.how === null ? t('settings.flow.landsProject') : t('settings.flow.landsBy', { how: landsAs(taken.lands.how) })),
        ))}</p>
      </section>
      <div ref={flow} className="workflow" data-holds={held ? ('use' in held ? 'use' : 'step') : undefined}>
        <Steps hand={hand} list={main} steps={its.steps} isOn />
      </div>
    </>
  );
}

interface Hand {
  its: Workflow;
  keep(to: Workflow): Promise<boolean>;
  taken: Taken;
  held: Held | null;
  drags(what: Held): object;
  drop(spot: Spot): void;
  add(kind: Kind, spot: Spot): Promise<boolean>;
  goes(id: string, spot: Spot): Promise<boolean>;
  /** What is held goes to an agent; null: whoever works. */
  useIt(id: string | null): void;
}

/** What can be laid, for a hand that drags. A press adds it too, so nobody has to. On a phone each place offers it instead. */
function Shelf({ its, drags, onAdd, onUse }: { its: Workflow; drags: Hand['drags']; onAdd: (kind: Kind) => void; onUse: (name: string) => void }) {
  const known = useKnown();
  const [more, setMore] = useState<string[]>([]);
  const chip = (key: string, label: string, Icon: LucideIcon, what: Held, onPress: () => void, off = false) => (
    <button key={key} type="button" className="workflow-chip" disabled={off} onClick={onPress} {...drags(what)}><Icon /><span>{label}</span></button>
  );
  const row = (names: string[], Icon: LucideIcon, hint: string) => {
    const first = [...new Set([...usedIn(its), ...more].filter((name) => names.includes(name)).concat(names))].slice(0, Math.max(lying, more.length));
    return (
      <div>
        {first.map((name) => chip(name, usedName(name), Icon, { use: name }, () => onUse(name)))}
        {names.length > first.length && <Menu find button={<Button kind="bare" opens label={t('settings.more')} hint={hint} />} items={names.filter((name) => !first.includes(name)).map((name) => ({ label: usedName(name), onPress: () => setMore((all) => [name, ...all]) }))} />}
      </div>
    );
  };
  return (
    <section className="workflow-shelf" aria-label={t('settings.flow.shelf')}>
      <h2>{t('surface.steps')}</h2>
      <div>{kinds.filter((kind) => kind !== 'land').map((kind) => chip(kind, t(`settings.flow.kind.${kind}`), icons[kind], { kind }, () => onAdd(kind), !fits(its, kind, { list: main, at: its.steps.length - 1 })))}</div>
      <h2>{t('desk.skills.name')}</h2>
      {row(known.skills, Sparkles, t('desk.skills.name'))}
      {known.servers.length > 0 && <><h2>{t('desk.servers.name')}</h2>{row(known.servers, Plug, t('desk.servers.name'))}</>}
      <p>{t('settings.flow.shelf')}</p>
    </section>
  );
}

/** The names of what the agents have: our own skills first. */
function useKnown(): { skills: string[]; servers: string[] } {
  const skills = useDesk('skills', z.array(SkillLineSchema)).value ?? [];
  const servers = useDesk('servers', ServersSchema).value?.servers ?? [];
  const names = (all: { name: string }[]) => [...new Set(all.map(({ name }) => name))].toSorted((one, other) => one.localeCompare(other));
  return { skills: [...new Set([...SkillIdSchema.options, ...names(skills)])], servers: names(servers) };
}

function Steps({ hand, list, steps, isOn }: { hand: Hand; list: string; steps: Step[]; isOn: boolean }) {
  const { its, taken } = hand;
  const isTaken = (step: Step) => (step.kind === 'land' ? taken.lands?.id === step.id : step.kind === 'branch' ? step.cases.some(({ id }) => taken.cases.includes(id) || taken.decides?.id === id) : taken.checks.some(({ id }) => id === step.id));
  const last = steps.at(-1);
  // Where all of it was gone through, it goes on behind its last step.
  const isThrough = isOn && taken.decides === null && (last ? isTaken(last) && last.kind !== 'land' && (last.kind !== 'branch' || last.cases.some((one) => taken.cases.includes(one.id) && !hasLanded(one, taken))) : true);
  return (
    <ol className="workflow-steps">
      {list === main && <li data-on><Work hand={hand} /></li>}
      {steps.map((step, at) => (
        <li key={step.id} data-on={isTaken(step) || undefined} data-step={step.id}>
          <Place hand={hand} spot={{ list, at }} />
          <Card hand={hand} step={step} isFixed={isFixed(its, step.id)} />
          {step.kind === 'branch' && <Cases hand={hand} cases={step.cases} />}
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
  const offered = kinds.filter((kind) => fits(its, kind, spot));
  const isOpen = held !== null && !('use' in held) && ('step' in held ? fits(its, held.step, spot, true) : fits(its, held.kind, spot));
  if (isOpen) {
    return (
      <div className="workflow-place" data-over={isOver || undefined} onDragOver={(event) => { if (!event.dataTransfer.types.includes(dragged)) return; event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(event) => { event.preventDefault(); setOver(false); drop(spot); }}>
        <span className="put">{t('settings.flow.putHere')}</span>
      </div>
    );
  }
  return (
    <div className="workflow-place">
      {offered.length > 0 && <Menu button={<Button icon={Plus} hint={t('settings.flow.addHere')} />} items={offered.map((kind) => ({ label: t(`settings.flow.kind.${kind}`), icon: icons[kind], onPress: () => void add(kind, spot) }))} />}
    </div>
  );
}

/** Lets something to be used be dropped on an agent. */
function Taker({ hand: { held, useIt }, id, children }: { hand: Hand; id: string | null; children: ReactNode }) {
  const [isOver, setOver] = useState(false);
  const takes = held !== null && 'use' in held;
  return (
    <div className="workflow-taker" data-takes={takes || undefined} data-over={(takes && isOver) || undefined} onDragOver={(event) => { if (!takes) return; event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(event) => { if (!takes) return; event.preventDefault(); setOver(false); useIt(id); }}>
      {children}
    </div>
  );
}

function Face({ kind, says, by, more, uses = [], isCode = false }: { kind: Kind | 'work'; says: string; by: ReturnType<typeof byWhom>; more?: string | undefined; uses?: string[]; isCode?: boolean }) {
  const Icon = icons[kind];
  return (
    <button type="button" className="workflow-card">
      <Icon />
      <b>{t(`settings.flow.kind.${kind}`)}</b>
      {by && <small className="by" data-by={by}>{t(`settings.flow.by.${by}`)}</small>}
      <small>{isCode ? <code>{says}</code> : <bdi>{says}</bdi>}</small>
      {more && <small>{more}</small>}
      {uses.length > 0 && <small className="uses">{t('settings.flow.must')} {uses.map((name) => <bdi key={name}>{usedName(name)}</bdi>)}</small>}
    </button>
  );
}

function Work({ hand }: { hand: Hand }) {
  const { its, keep } = hand;
  return (
    <Taker hand={hand} id={null}>
      <Over kind="dialog" name={t('settings.flow.kind.work')} focus="by-key" button={<Face kind="work" says={t('settings.flow.does.work')} by={null} uses={its.uses} />}>
        {() => <div className="workflow-set"><Uses uses={its.uses} onUse={(name, isOn) => void keep(use(its, null, name, isOn))} /></div>}
      </Over>
    </Taker>
  );
}

function Card({ hand, step, isFixed: stays }: { hand: Hand; step: Step; isFixed: boolean }) {
  const more = step.kind === 'ask' ? t('settings.flow.fails.no') : 'fails' in step ? (step.fails === 'back' ? t('settings.flow.fails.said', { count: step.times }) : t(`settings.flow.fails.${step.fails === 'on' ? 'saidOn' : 'saidAsk'}`)) : undefined;
  const face = <Face kind={step.kind} says={saysOf(step)} by={byWhom(step)} more={more} uses={step.kind === 'check' ? step.uses : []} isCode={step.kind === 'run' && step.command !== null} />;
  const card = (
    <Over kind="dialog" name={t(`settings.flow.kind.${step.kind}`)} focus="by-key" button={face}>
      {(close) => <div className="workflow-set"><Settings hand={hand} step={step} />{!stays && <Moves hand={hand} step={step} close={close} />}</div>}
    </Over>
  );
  return <div className="workflow-drag" {...(stays ? {} : hand.drags({ step }))}>{step.kind === 'check' ? <Taker hand={hand} id={step.id}>{card}</Taker> : card}</div>;
}

function Moves({ hand: { its, keep, goes }, step, close }: { hand: Hand; step: Step; close: () => void }) {
  const [up, down] = [next(its, step.id, -1), next(its, step.id, 1)];
  return (
    <div className="leaf-acts">
      <Button label={t('box.up')} off={!up} onPress={async () => void (await goes(step.id, up!))} />
      <Button label={t('box.down')} off={!down} onPress={async () => void (await goes(step.id, down!))} />
      <Button kind="bare" label={t('settings.webhooks.remove')} onPress={() => { close(); void keep(take(its, step.id)); }} />
    </div>
  );
}

/** One of a few, as a line with a menu. */
function Pick<T extends string>({ name, note, value, options, onPick }: { name: string; note?: string | undefined; value: T; options: { value: T; label: string }[]; onPick: (value: T) => void }) {
  const items: MenuItem[] = options.map((one) => ({ label: one.label, on: one.value === value, onPress: () => onPick(one.value) }));
  return <Line name={name} note={note}><Menu button={<Button opens label={options.find((one) => one.value === value)?.label ?? value} name={`${name}: ${options.find((one) => one.value === value)?.label ?? value}`} />} items={items} /></Line>;
}

function Settings({ hand, step }: { hand: Hand; step: Step }) {
  const { its, keep } = hand;
  const set = <S extends Step>(one: S, part: Partial<S>) => keep(change(its, one, part));
  const presets = useAgents().value?.presets ?? [];
  const needed = (text: string) => (text === '' ? t('settings.flow.empty') : undefined);
  const fails = (one: Extract<Step, { fails: string }>) => (
    <>
      <Pick name={t('settings.flow.fails.name')} value={one.fails} options={(['back', 'on', 'ask'] as const).map((how) => ({ value: how, label: t(`settings.flow.fails.${how}`) }))} onPick={(how) => void set(one, { fails: how })} />
      {one.fails === 'back' && <Pick name={t('settings.flow.fails.times')} value={String(one.times)} options={[...new Set([1, 2, 3, 5, 10, one.times])].toSorted((a, b) => a - b).map((count) => ({ value: String(count), label: t('settings.flow.fails.timesOf', { count }) }))} onPick={(count) => void set(one, { times: Number(count) })} />}
    </>
  );
  switch (step.kind) {
    case 'run': return <><TextLine label={t('settings.agent.command')} note={t('settings.flow.testsNote')} value={step.command ?? ''} onKeep={(text) => set(step, { command: text || null })} />{fails(step)}</>;
    case 'measure': return (
      <>
        <TextLine label={t('settings.agent.command')} value={step.command} faultOf={needed} onKeep={(command) => set(step, { command })} />
        <TextLine label={t('settings.flow.target')} note={t('settings.flow.targetNote')} value={step.target} faultOf={(text) => (typeof targetOf(text) === 'object' ? undefined : t('settings.flow.targetWrong'))} onKeep={(target) => set(step, { target })} />
        {fails(step)}
      </>
    );
    case 'check': return (
      <>
        <Pick name={t('settings.flow.task')} value={step.does} options={(['read', 'try'] as const).map((does) => ({ value: does, label: t(`settings.flow.does.${does}`) }))} onPick={(does) => void set(step, { does, ...(step.pictures && { pictures: false }) })} />
        <Pick name={t('settings.flow.who')} value={step.who ?? ''} options={[{ value: '', label: t('settings.flow.anyAgent') }, ...presets.flatMap(({ slug }) => (slug ? [{ value: slug, label: `@${slug}` }] : [])), ...(step.who !== null && presets.every(({ slug }) => slug !== step.who) ? [{ value: step.who, label: `@${step.who}` }] : [])]} onPick={(who) => void set(step, { who: who || null })} />
        {step.does === 'try' && <div className="leaf-switch"><Switch label={t('settings.flow.pictures')} hint={t('settings.flow.picturesNote', { count: mostProofPictures })} on={step.pictures === true} onChange={(pictures) => void set(step, { pictures })} /></div>}
        <Uses uses={step.uses} onUse={(name, isOn) => void keep(use(its, step.id, name, isOn))} />
        {fails(step)}
      </>
    );
    case 'ask': return <TextLine label={t('settings.flow.question')} value={step.question} faultOf={needed} onKeep={(question) => set(step, { question })} />;
    case 'land': return <Pick name={t('settings.flow.lands')} note={step.how === 'alone' ? t('settings.flow.aloneNote') : undefined} value={step.how ?? 'project'} options={(['project', 'merge', 'alone', 'merge-push', 'pull-request'] as const).map((how) => ({ value: how, label: landsAs(how === 'project' ? null : how) }))} onPick={(how) => void set(step, { how: how === 'project' ? null : how })} />;
    case 'branch': return <Conditions step={step} onChange={(cases) => void set(step, { cases })} />;
  }
}

/** The names somebody is told to use, and those that can be added. */
function Uses({ uses, onUse }: { uses: string[]; onUse: (name: string, isOn: boolean) => void }) {
  const { skills, servers } = useKnown();
  const items = (names: string[], icon: LucideIcon): MenuItem[] => names.filter((name) => !uses.includes(name)).map((name) => ({ label: usedName(name), icon, onPress: () => onUse(name, true) }));
  return (
    <>
      <Line name={t('settings.flow.must')} note={t('settings.flow.mustNote')}><Menu find button={<Button label={t('settings.add')} name={`${t('settings.flow.must')}: ${t('settings.add')}`} />} items={[...items(skills, Sparkles), 'line', ...items(servers, Plug)]} /></Line>
      {uses.map((name) => <Line key={name} name={<bdi>{usedName(name)}</bdi>}><Button kind="bare" icon={X} hint={t('box.remove', { name: usedName(name) })} onPress={() => onUse(name, false)} /></Line>)}
    </>
  );
}

const conditions = ['large', 'risky', 'large-or-risky', 'files', 'failed', 'command'] as const;
function conditionOf(kind: Condition['kind'], was: Condition | null): Condition {
  switch (kind) {
    case 'large': case 'large-or-risky': return { kind, ...(was && 'lines' in was ? { lines: was.lines, files: was.files } : large) };
    case 'files': return { kind, files: ['web/**'] };
    case 'command': return { kind, command: './check.sh' };
    default: return { kind };
  }
}

const patternsIn = (text: string) => text.split(',').map((one) => one.trim()).filter(Boolean);

function Conditions({ step: { cases }, onChange }: { step: Extract<Step, { kind: 'branch' }>; onChange: (cases: Case[]) => void }) {
  const set = (id: string, when: Condition) => onChange(cases.map((one) => (one.id === id ? { ...one, when } : one)));
  const count = (label: string, value: number, most: number, onKeep: (count: number) => void) => <TextLine kind="number" label={label} value={number(value)} faultOf={wholeFrom(0, most)} onKeep={(text) => onKeep(countIn(text)!)} />;
  const free = conditions.find((kind) => cases.every(({ when }) => when?.kind !== kind))!;
  return (
    <>
      {cases.map(({ id, when }, at) => when && (
        <section key={id} className="workflow-case">
          <Pick name={t(at === 0 ? 'settings.flow.when.if' : 'settings.flow.when.else')} value={when.kind} options={conditions.map((kind) => ({ value: kind, label: t(`settings.flow.choose.${kind}`) }))} onPick={(kind) => set(id, conditionOf(kind, when))} />
          {'lines' in when && <>{count(t('settings.flow.lines'), when.lines, 1_000_000, (lines) => set(id, { ...when, lines }))}{count(t('settings.flow.files'), when.files, 100_000, (files) => set(id, { ...when, files }))}</>}
          {when.kind === 'files' && <TextLine label={t('settings.flow.files')} note={t('settings.flow.filesNote')} value={when.files.join(', ')} faultOf={(text) => (patternsIn(text).length === 0 ? t('settings.flow.empty') : undefined)} onKeep={(text) => set(id, { ...when, files: patternsIn(text) })} />}
          {when.kind === 'command' && <TextLine label={t('settings.agent.command')} note={t('settings.flow.commandNote')} value={when.command} faultOf={(text) => (text === '' ? t('settings.flow.empty') : undefined)} onKeep={(command) => set(id, { ...when, command })} />}
          {cases.length > 2 && <div className="leaf-acts"><Button kind="bare" label={t('settings.flow.removeCase')} onPress={() => onChange(cases.filter((one) => one.id !== id))} /></div>}
        </section>
      ))}
      <div className="leaf-acts"><Button icon={Plus} label={t('settings.flow.addCase')} off={cases.length >= 4} onPress={() => onChange(cases.toSpliced(-1, 0, { id: newStep('ask', '-').id, when: conditionOf(free, null), steps: [] }))} /></div>
    </>
  );
}

/** The ways of a branch, side by side. Those that do not land come together again. */
function Cases({ hand, cases }: { hand: Hand; cases: Case[] }) {
  const { taken } = hand;
  const middle = (at: number) => ((at + 0.5) / cases.length) * 100;
  /** From the middle of these ways to where the line goes on. */
  const bar = (which: number[], look: string) => {
    if (which.length === 0) return null;
    const [from, to] = [Math.min(50, ...which.map(middle)), Math.max(50, ...which.map(middle))];
    return <i className="workflow-bar" data-look={look} style={{ '--from': `${from}%`, '--wide': `${to - from}%` } as CSSProperties} />;
  };
  const on = cases.findIndex(({ id }) => taken.cases.includes(id));
  const back = cases.flatMap((one, at) => (ends(one.steps) ? [] : [at]));
  return (
    <div className="workflow-cases">
      {bar(cases.map((_, at) => at), 'out')}
      {on >= 0 && bar([on], 'out on')}
      {cases.map((one, at) => (
        <section key={one.id} data-on={at === on || undefined} aria-label={whenSays(one.when)}>
          <h3>{one.when && <small>{t(at === 0 ? 'settings.flow.when.if' : 'settings.flow.when.else')} </small>}<bdi>{one.when && one.when.kind !== 'command' ? lowerFirst(whenSays(one.when)) : whenSays(one.when)}</bdi></h3>
          <Steps hand={hand} list={one.id} steps={one.steps} isOn={at === on} />
        </section>
      ))}
      {bar(back, 'in')}
      {on >= 0 && !hasLanded(cases[on]!, taken) && taken.decides === null && bar([on], 'in on')}
    </div>
  );
}
