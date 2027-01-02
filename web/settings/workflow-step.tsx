import { Plus, Plug, Sparkles, X, type LucideIcon } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { z } from 'zod';
import { ServersSchema, SkillLineSchema } from '../../protocol/agent-files.ts';
import { mostProofPictures, SkillIdSchema } from '../../protocol/goals.ts';
import { targetOf } from '../../protocol/measured.ts';
import type { Agent } from '../../protocol/services.ts';
import { mostAgents, type Builder, type Case, type Condition, type Step, type StepAgent, type Workflow } from '../../protocol/workflows.ts';
import { ModelMenu } from '../chat/model-menu.tsx';
import { effortWord, modelOf, nameOfChosen, saysOf } from '../chat/models.ts';
import { KeepPreset } from '../chat/presets.tsx';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { Switch } from '../parts/switch.tsx';
import { TagInput } from '../parts/tag-input.tsx';
import { facts, number, t } from '../words/words.ts';
import { useAgents } from './ask.ts';
import { useDesk } from './desk/ask.ts';
import { countIn, Line, TextLine, wholeFrom } from './pieces.tsx';
import { change, large, newStep, use } from './workflow-tree.ts';

/** What can be set at one step of a workflow. */

/** The workflow a step stands in, and what keeps it once it is changed. */
export interface Laid { its: Workflow; keep(to: Workflow): Promise<boolean> }

/** Our own skills by the name the page of the levels gives them. */
export const usedName = (name: string): string => { const own = SkillIdSchema.safeParse(name); return own.success ? t(`settings.work.skill.${own.data}.name`) : name; };

export const landsAs = (how: Extract<Step, { kind: 'land' }>['how']): string => (how === null ? t('settings.flow.does.project') : how === 'alone' ? t('settings.flow.does.alone') : t(`settings.projects.how.${how}`));
/** An agent of a step in a few words, without its own name: its mark stands beside them. */
export const agentSays = (one: StepAgent, agents: Agent[]): string => facts(nameOfChosen(one, agents), one.effort !== null && effortWord(one.effort));

export function whenSays(when: Condition | null): string {
  if (!when) return t('settings.flow.when.otherwise');
  switch (when.kind) {
    case 'large': case 'large-or-risky': return t(`settings.flow.when.${when.kind}`, { lines: when.lines, files: when.files });
    case 'files': return t('settings.flow.when.files', { files: when.files.join(', ') });
    case 'command': return t('settings.flow.when.command', { command: when.command });
    default: return t(`settings.flow.when.${when.kind}`);
  }
}

/** The names of what the agents have: our own skills first. */
function useKnown(): { skills: string[]; servers: string[] } {
  const skills = useDesk('skills', z.array(SkillLineSchema)).value ?? [];
  const servers = useDesk('servers', ServersSchema).value?.servers ?? [];
  const names = (all: { name: string }[]) => [...new Set(all.map(({ name }) => name))].toSorted((one, other) => one.localeCompare(other));
  return { skills: [...new Set([...SkillIdSchema.options, ...names(skills)])], servers: names(servers) };
}

/** Whoever works on the goal: the agent of its chat, or one the workflow brings. */
export function WorkSettings({ hand: { its, keep } }: { hand: Laid }): ReactNode {
  const { value } = useAgents();
  const { agent } = its;
  const setAgent = (next: StepAgent | undefined) => void keep({ ...its, agent: next });
  return (
    <>
      <div>
        {/* Whoever plans for others has a model of its own in any case. */}
        {its.builders ? <Line name={t('schedule.agent')} note={t('settings.flow.ownNote')}><NamedPick of={t('settings.flow.plan')} agents={value?.agents ?? []} one={agent ?? null} onChange={setAgent} /></Line> : (
          <>
            <Line name={t('settings.flow.who')} note={agent && t('settings.flow.ownNote')}>
              <Choice name={t('settings.flow.who')} value={agent ? 'own' : 'chat'} options={[{ value: 'chat', label: t('settings.flow.asChat') }, { value: 'own', label: t('settings.flow.own') }]} onChange={(how) => { if (how === 'chat') setAgent(undefined); else if (value) setAgent(begun(value.agents)); }} />
            </Line>
            {agent && <Line name={t('schedule.agent')}><AgentPick agents={value?.agents ?? []} one={agent} onChange={setAgent} /></Line>}
          </>
        )}
      </div>
      <div><Uses uses={its.uses} onUse={(name, isOn) => void keep(use(its, null, name, isOn))} /></div>
    </>
  );
}

/** As new chats begin with it. `not`: another provider first, for it sees what the others do not. */
function begun(agents: Agent[], not: StepAgent[] = []): StepAgent {
  const ready = agents.filter(({ installed, signedIn, barred }) => installed && signedIn !== false && !barred);
  const its = ready.find(({ id }) => not.every(({ adapter }) => adapter !== id)) ?? ready[0] ?? agents[0]!;
  return { adapter: its.id, model: its.start.model, effort: its.start.climbs?.at(-1) ?? its.start.effort };
}

function AgentPick({ agents, one, onChange }: { agents: Agent[]; one: StepAgent; onChange: (one: StepAgent) => void }) {
  const agentOf = (adapter: string) => agents.find(({ id }) => id === adapter);
  return (
    <ModelMenu
      agents={agents} agent={agentOf(one.adapter)} options={{ model: one.model, effort: one.effort, permission: 'ask', fast: false }} beside=""
      onChange={({ model = one.model, effort = one.effort }) => onChange({ ...one, model, effort })}
      onPick={({ adapter, model, options }) => {
        const fits = one.effort === null || modelOf(agentOf(adapter), model)?.efforts.includes(one.effort);
        onChange({ adapter, model, effort: options ? options.effort : fits ? one.effort : null });
      }}
    />
  );
}

/** An agent whose model the person has to choose by its name; `one` null: they have not yet. `of`: what it is for. */
export function NamedPick({ of, agents, one, opens, onChange }: { of: string; agents: Agent[]; one: StepAgent | null; opens?: boolean; onChange: (one: Builder) => void }) {
  const agentOf = (adapter: string) => agents.find(({ id }) => id === adapter);
  const set = ({ model, ...rest }: StepAgent) => { if (model !== null) onChange({ ...rest, model }); };
  return (
    <ModelMenu
      // One that names no models has none to choose.
      agents={agents.filter(({ models }) => models.length > 0)} agent={one ? agentOf(one.adapter) : undefined} options={{ model: one?.model ?? null, effort: one?.effort ?? null, permission: 'ask', fast: false }} beside="" of={of} opens={opens} unchosen={t('settings.flow.chooseModel')}
      onChange={({ model, effort }) => { if (one) set({ ...one, ...(model !== undefined && { model }), ...(effort !== undefined && { effort }) }); }}
      onPick={({ adapter, model, options }) => {
        const keeps = one && one.effort !== null && modelOf(agentOf(adapter), model)?.efforts.includes(one.effort);
        set({ adapter, model, effort: options ? options.effort : keeps ? one.effort : null });
      }}
    />
  );
}

/** Those who write the code, a line for each; null: its model is still to be chosen. The last one with a model cannot be taken away. */
function BuilderLines({ builders, onChange }: { builders: (Builder | null)[]; onChange: (builders: (Builder | null)[]) => void }) {
  const { value } = useAgents();
  const acts = useRef<HTMLDivElement>(null);
  const isLast = (one: Builder | null) => one !== null && builders.filter((other) => other !== null).length === 1;
  /** Its button goes with it, and the focus to where another one is added. */
  const remove = (at: number) => {
    flushSync(() => onChange(builders.toSpliced(at, 1)));
    acts.current?.querySelector('button')?.focus();
  };
  return (
    <>
      {builders.map((one, at) => {
        const name = builders.length > 1 ? `${t('settings.flow.build')} ${number(at + 1)}` : t('settings.flow.build');
        return (
          <Line key={at} name={name} note={at === 0 && t('settings.flow.buildDoes')}>
            <NamedPick of={name} agents={value?.agents ?? []} one={one} onChange={(next) => onChange(builders.with(at, next))} />
            {builders.length > 1 && !isLast(one) && <Button kind="bare" icon={X} hint={t('box.remove', { name })} onPress={() => remove(at)} />}
          </Line>
        );
      })}
      <div ref={acts} className="leaf-acts"><Button icon={Plus} label={t('settings.flow.addModel')} off={builders.length >= mostAgents} onPress={() => onChange([...builders, null])} /></div>
    </>
  );
}

/** The same in a workflow that is laid already: what has no model yet stands only here. */
export function BuildSettings({ hand: { its, keep } }: { hand: Laid }): ReactNode {
  const kept = its.builders!;
  const [draft, setDraft] = useState<(Builder | null)[]>(kept);
  const named = (some: typeof draft) => some.filter((one) => one !== null);
  const isSame = (some: Builder[]) => some.length === kept.length && some.every(({ adapter, model, effort }, at) => adapter === kept[at]!.adapter && model === kept[at]!.model && effort === kept[at]!.effort);
  // Each line stays where it is while its model is chosen. What was changed elsewhere, or undone, takes the place of the draft.
  return <div><BuilderLines builders={isSame(named(draft)) ? draft : kept} onChange={(next) => {
    const some = named(next);
    setDraft(next);
    if (!isSame(some)) void keep({ ...its, builders: some });
  }} /></div>;
}

/** Who does a check: any other agent, those that are chosen here, or a preset. */
function Who({ hand, step }: { hand: Laid; step: Extract<Step, { kind: 'check' }> }) {
  const { value } = useAgents();
  const { agents = [], presets = [] } = value ?? {};
  const set = (part: Partial<typeof step>) => void hand.keep(change(hand.its, step, part));
  const called = presets.flatMap(({ slug, ...one }) => (slug ? [{ value: slug, label: `@${slug}`, about: facts(saysOf(one, agents), one.note) }] : []));
  // One that is gone still says which it was.
  const all = step.who === null || called.some(({ value: slug }) => slug === step.who) ? called : [{ value: step.who, label: `@${step.who}` }, ...called];
  const { agents: own } = step;
  const how = own ? 'own' : step.who === null ? 'any' : 'preset';
  const turn = (to: typeof how) => {
    if (to === 'any') set({ who: null, agents: undefined });
    else if (to === 'preset') set({ who: all[0]!.value, agents: undefined });
    else if (value) set({ who: null, agents: [begun(agents)] });
  };
  const wish = own?.map((one) => ({ ...one, permission: agents.find(({ id }) => id === one.adapter)?.start.permission ?? 'ask' }));
  return (
    <>
      <Line name={t('settings.flow.who')} note={own && own.length > 1 && t('settings.flow.each')}>
        <Choice
          name={t('settings.flow.who')} value={how} onChange={turn}
          options={[{ value: 'any', label: t('settings.flow.anyAgent') }, { value: 'own', label: t('settings.flow.own') }, ...(all.length > 0 ? [{ value: 'preset' as const, label: t('box.presets.one') }] : [])]}
        />
      </Line>
      {how === 'preset' && <Pick name={t('box.presets.one')} note={called.find((one) => one.value === step.who)?.about} value={step.who!} options={all} onPick={(who) => set({ who })} />}
      {own?.map((one, at) => {
        const name = own.length > 1 ? `${t('schedule.agent')} ${number(at + 1)}` : t('schedule.agent');
        return (
          <Line key={at} name={name}>
            <AgentPick agents={agents} one={one} onChange={(next) => set({ agents: own.with(at, next) })} />
            {own.length > 1 && <Button kind="bare" icon={X} hint={t('box.remove', { name })} onPress={() => set({ agents: own.toSpliced(at, 1) })} />}
          </Line>
        );
      })}
      {own && wish && (
        <div className="leaf-acts">
          <KeepPreset wish={{ ...wish[0]!, ...(wish.length > 1 && { others: wish.slice(1) }) }} beside="" label={t('settings.flow.savePreset')} onKept={(slug) => set({ who: slug, agents: undefined })} />
          <Button icon={Plus} label={t('settings.agent.add')} off={!value || own.length >= mostAgents} onPress={() => set({ agents: [...own, begun(agents, own)] })} />
        </div>
      )}
    </>
  );
}

/** One of a few, as a line with a menu. */
export function Pick<T extends string>({ name, note, value, options, onPick }: { name: string; note?: string | undefined; value: T; options: { value: T; label: string; about?: string }[]; onPick: (value: T) => void }) {
  const items: MenuItem[] = options.map(({ value: its, ...one }) => ({ ...one, on: its === value, onPress: () => onPick(its) }));
  return <Line name={name} note={note}><Menu button={<Button opens label={options.find((one) => one.value === value)?.label ?? value} name={`${name}: ${options.find((one) => one.value === value)?.label ?? value}`} />} items={items} /></Line>;
}

/** All that can be set at a step. */
export function StepSettings({ hand, step }: { hand: Laid; step: Step }): ReactNode {
  const { its, keep } = hand;
  const set = <S extends Step>(one: S, part: Partial<S>) => keep(change(its, one, part));
  const needed = (text: string) => (text === '' ? t('settings.flow.empty') : undefined);
  /** `more`: what stands over it, in the second of the two columns. */
  const fails = (one: Extract<Step, { fails: string }>, more?: ReactNode) => (
    <div>
      {more}
      <Pick name={t('settings.flow.fails.name')} value={one.fails} options={(['back', 'on', 'ask'] as const).map((how) => ({ value: how, label: t(`settings.flow.fails.${how}`) }))} onPick={(how) => void set(one, { fails: how })} />
      {one.fails === 'back' && <Pick name={t('settings.flow.fails.times')} value={String(one.times)} options={[...new Set([1, 2, 3, 5, 10, one.times])].toSorted((a, b) => a - b).map((count) => ({ value: String(count), label: t('settings.flow.fails.timesOf', { count }) }))} onPick={(count) => void set(one, { times: Number(count) })} />}
    </div>
  );
  switch (step.kind) {
    case 'run': return <><div><TextLine label={t('settings.agent.command')} note={t('settings.flow.testsNote')} value={step.command ?? ''} onKeep={(text) => set(step, { command: text || null })} /></div>{fails(step)}</>;
    case 'measure': return (
      <>
        <div>
          <TextLine label={t('settings.agent.command')} value={step.command} faultOf={needed} onKeep={(command) => set(step, { command })} />
          <TextLine label={t('settings.flow.target')} note={t('settings.flow.targetNote')} value={step.target} faultOf={(text) => (typeof targetOf(text) === 'object' ? undefined : t('settings.flow.targetWrong'))} onKeep={(target) => set(step, { target })} />
        </div>
        {fails(step)}
      </>
    );
    case 'check': return (
      <>
        <div>
          <Pick name={t('settings.flow.task')} value={step.does} options={(['read', 'try'] as const).map((does) => ({ value: does, label: t(`settings.flow.does.${does}`) }))} onPick={(does) => void set(step, { does, ...(step.pictures && { pictures: false }) })} />
          {step.does === 'try' && <div className="leaf-switch"><Switch label={t('settings.flow.pictures')} hint={t('settings.flow.picturesNote', { count: mostProofPictures })} on={step.pictures === true} onChange={(pictures) => void set(step, { pictures })} /></div>}
          <Who hand={hand} step={step} />
        </div>
        {fails(step, <Uses uses={step.uses} onUse={(name, isOn) => void keep(use(its, step.id, name, isOn))} />)}
      </>
    );
    case 'ask': return <div><TextLine label={t('settings.flow.question')} note={t('settings.flow.fails.no')} value={step.question} faultOf={needed} onKeep={(question) => set(step, { question })} /></div>;
    case 'land': return <div><Pick name={t('settings.flow.lands')} note={step.how === 'alone' ? t('settings.flow.aloneNote') : undefined} value={step.how ?? 'project'} options={(['project', 'merge', 'alone', 'merge-push', 'pull-request'] as const).map((how) => ({ value: how, label: landsAs(how === 'project' ? null : how) }))} onPick={(how) => void set(step, { how: how === 'project' ? null : how })} /></div>;
    case 'branch': return <><p>{t('settings.flow.does.branch')}</p><Conditions step={step} onChange={(cases) => void set(step, { cases })} /></>;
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

/** A condition without a file is none: the last one that is taken off stays what it was until another is there. */
function Patterns({ files, onKeep }: { files: string[]; onKeep: (files: string[]) => void }) {
  const [isEmpty, setEmpty] = useState(false);
  return <TagInput look="row" label={t('settings.flow.files')} note={t('settings.flow.filesNote')} value={isEmpty ? [] : files} wrong={isEmpty ? t('settings.flow.empty') : undefined} onChange={(next) => { setEmpty(next.length === 0); if (next.length > 0) onKeep(next); }} />;
}

function Conditions({ step: { cases }, onChange }: { step: Extract<Step, { kind: 'branch' }>; onChange: (cases: Case[]) => void }) {
  const set = (id: string, when: Condition) => onChange(cases.map((one) => (one.id === id ? { ...one, when } : one)));
  const count = (label: string, value: number, most: number, onKeep: (count: number) => void) => <TextLine kind="number" step={most > 100_000 ? 50 : 1} least={0} most={most} label={label} value={number(value)} faultOf={wholeFrom(0, most)} onKeep={(text) => onKeep(countIn(text)!)} />;
  const free = conditions.find((kind) => cases.every(({ when }) => when?.kind !== kind))!;
  return (
    <>
      {cases.map(({ id, when }, at) => when && (
        <section key={id} className="workflow-case">
          <Pick name={t(at === 0 ? 'settings.flow.when.if' : 'settings.flow.when.else')} value={when.kind} options={conditions.map((kind) => ({ value: kind, label: t(`settings.flow.choose.${kind}`) }))} onPick={(kind) => set(id, conditionOf(kind, when))} />
          {'lines' in when && <>{count(t('settings.flow.lines'), when.lines, 1_000_000, (lines) => set(id, { ...when, lines }))}{count(t('settings.flow.files'), when.files, 100_000, (files) => set(id, { ...when, files }))}</>}
          {when.kind === 'files' && <Patterns files={when.files} onKeep={(files) => set(id, { ...when, files })} />}
          {when.kind === 'command' && <TextLine label={t('settings.agent.command')} note={t('settings.flow.commandNote')} value={when.command} faultOf={(text) => (text === '' ? t('settings.flow.empty') : undefined)} onKeep={(command) => set(id, { ...when, command })} />}
          {cases.length > 2 && <div className="leaf-acts"><Button kind="bare" label={t('settings.flow.removeCase')} onPress={() => onChange(cases.filter((one) => one.id !== id))} /></div>}
        </section>
      ))}
      <div className="leaf-acts"><Button icon={Plus} label={t('settings.flow.addCase')} off={cases.length >= 4} onPress={() => onChange(cases.toSpliced(-1, 0, { id: newStep('ask', '-').id, when: conditionOf(free, null), steps: [] }))} /></div>
    </>
  );
}
