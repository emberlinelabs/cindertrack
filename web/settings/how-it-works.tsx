import { Pencil, Plus } from 'lucide-react';
import { Fragment, useState, type ReactNode } from 'react';
import { mostLayers, standardLayers, type Level, type SkillId, type Way } from '../../protocol/goals.ts';
import { newId } from '../../protocol/ids.ts';
import type { Agent, SettingName, SettingsAnswer, Worth } from '../../protocol/services.ts';
import { asksOthers, mostWorkflows, type StepAgent, type Workflow } from '../../protocol/workflows.ts';
import { effortWord, nameOfChosen } from '../chat/models.ts';
import { addressOf, ofChat, settingUp } from '../frame/place.ts';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Logo } from '../parts/logo.tsx';
import { Menu } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { Switch } from '../parts/switch.tsx';
import { duration, facts, number, share, short, t, upperFirst } from '../words/words.ts';
import { useAgents, useSettings, type Moved, type SettingsHere } from './ask.ts';
import { BuiltInSkill } from './built-in-skill.tsx';
import { CapMenu } from './caps.tsx';
import { open } from './desk/shared.tsx';
import { Advanced, AsAll, GiveBack, Leaf, Line, Part, Troubles, useScope } from './pieces.tsx';
import { ChatWorkflow } from './chat-workflow.tsx';
import { PlanSetup } from './plan-setup.tsx';
import { WorkflowPage } from './workflow-page.tsx';
import { freeName, samples, type Sample } from './workflow-tree.ts';

type Here = SettingsHere & { answer: SettingsAnswer };
/** They only make sense together, so a project gives them back together. */
const switches: SettingName[] = ['level', 'workflow', 'wants', 'readFrom', 'skills', 'delegation', 'goals'];
/** A set of one's own is no choice: it is what the switches below have become. It stands there all the same, or the switch that makes it one would move away under the finger. */
const levels: Level[] = ['plain', 'saver', 'balanced', 'thorough', 'own'];

/** Whether what is said of `moved` still holds: other switches may have been pressed since, also on another device. */
function isStillSo(moved: Moved, { level, wants, workflow, delegation }: Way): boolean {
  const isOn = delegation.how !== 'off';
  const asksAnother = wants.includes('read') || wants.includes('tried') || (workflow !== null && asksOthers(workflow));
  return moved === 'delegation' ? isOn && asksAnother : moved === 'level' ? !isOn && level === 'saver' : moved === 'wants' && !isOn && !asksAnother;
}

/** What had to move with a change. It stands at the end of the page, held in view, for between the parts it would move what one presses next. A refusal goes before it. */
function MovedBy({ settings: { answer: { values }, moved, trouble, hush } }: { settings: Here }) {
  return moved && trouble === null && isStillSo(moved, values) ? <Notice level="info" onClose={hush}>{t(`settings.work.moved.${moved}`)}</Notice> : null;
}

/** All names a new workflow cannot have: beside a level of the same name nobody could tell them apart. */
const namesTaken = (workflows: Workflow[]): string[] => [...workflows.map(({ name }) => name), ...levels.map((level) => t(`settings.levels.${level}`))];

/** What "Plan and delegate" does, and once it has its models, who does it. */
function PlannedSays({ its }: { its: Workflow | undefined }) {
  const { agents = [] } = useAgents().value ?? {};
  if (!its?.builders) return t('settings.flow.plannedDoes');
  const reviews = its.steps.flatMap((step) => (step.kind === 'check' && step.agents ? step.agents : []));
  const says = (what: string, some: StepAgent[]) => some.length > 0 && t('state.with', { what, more: some.map((one) => nameOfChosen(one, agents)).join(t('state.comma')) });
  return facts(says(t('settings.flow.plan'), its.agent ? [its.agent] : []), says(t('settings.flow.build'), its.builders), says(t('settings.flow.does.read'), reviews));
}

/** `isSettingUp`: the models of "Plan and delegate" are being chosen. */
function Levels({ settings, isSettingUp }: { settings: Here; isSettingUp: boolean }) {
  const { answer: { values }, change } = settings;
  const { workflow, workflows } = values;
  const plan = workflows.find(({ planned }) => planned);
  const own = (one: Workflow, says: ReactNode) => (
    <div key={one.id} className="level-own">
      <label className="level">
        <input type="radio" name="level" checked={workflow?.id === one.id} onChange={() => change({ set: { workflow: one } }, back)} />
        <span><bdi>{one.name}</bdi></span>
        <small>{says}</small>
      </label>
      <Button kind="bare" icon={Pencil} hint={t('desk.commands.change', { name: one.name })} onPress={() => open('work', one.id)} />
    </div>
  );
  const isOwn = values.level === 'own' && workflow === null;
  const back = ({ values: { level, workflow: its } }: SettingsAnswer) => (level === 'own' && its === null ? { names: switches, text: t('settings.undone.level') } : null);
  return (
    <Part
      name={t('settings.work.level')}
      aside={<AsAll settings={settings} names={switches} of={t('settings.work.level')} />}
    >
      <div role="radiogroup" className="levels" aria-label={t('settings.work.level')} title={t('settings.work.reminds')}>
        {levels.map((level) => (
          <Fragment key={level}>
            {/* Nothing is changed by the press: whoever is to do it has to be chosen first. */}
            {level === 'own' && (plan ? own(plan, <PlannedSays its={plan} />) : (
              <label className="level" data-opens={isSettingUp || undefined}>
                <input type="radio" name="level" checked={false} onChange={() => { if (!isSettingUp) open('work', settingUp); }} />
                <span>{t('settings.flow.planned')}</span>
                <small><PlannedSays its={undefined} /></small>
              </label>
            ))}
            {/* Those the person laid stand before what the switches have become. */}
            {level === 'own' && workflows.filter((one) => one !== plan).map((one) => own(one, one.builders ? <PlannedSays its={one} /> : facts(...one.steps.map(({ kind }) => t(`settings.flow.kind.${kind}`)))))}
            <label className="level">
              <input type="radio" name="level" checked={level === 'own' ? isOwn : values.level === level} disabled={level === 'own' && !isOwn} onChange={() => change({ set: { level } }, back)} />
              <span>{t(`settings.levels.${level}`)}</span>
              <small>{t(`settings.work.does.${level}`)}</small>
            </label>
          </Fragment>
        ))}
      </div>
      <NewWorkflow />
    </Part>
  );
}

/** A workflow of one's own begins as one that is there: a page without a step says nothing of what it is for. It holds everywhere, whatever project one looks at. */
function NewWorkflow() {
  const all = useSettings(null);
  if (!all.answer) return null;
  const { workflows } = all.answer.values;
  const begin = async (sample: Sample, label: string) => {
    const its = { id: newId(), name: freeName(label, [...namesTaken(workflows), t('settings.flow.planned')]), ...samples[sample](t('settings.flow.askFirst')) };
    if (await all.change((now) => ({ set: { workflows: [...now.workflows, its] } }))) open('work', its.id);
  };
  const items = (Object.keys(samples) as Sample[]).map((sample) => {
    const isOurs = sample === 'risk' || sample === 'screens';
    const label = t(isOurs ? `settings.flow.${sample}` : `settings.levels.${sample}`);
    return { label, about: t(isOurs ? `settings.flow.${sample}Does` : `settings.work.does.${sample}`), onPress: () => begin(sample, label) };
  });
  return (
    <div className="leaf-acts">
      <Menu button={<Button icon={Plus} opens label={t('settings.flow.new')} off={workflows.length >= mostWorkflows} />} items={items} />
      {all.trouble && <Notice level="trouble" onClose={all.hush}>{t('settings.notSaved', { why: all.trouble })}</Notice>}
    </div>
  );
}

/** What agents get of ours for a goal, and to build with. */
function Tools({ settings }: { settings: Here }) {
  const { answer: { values }, change } = settings;
  return (
    <Part name={t('settings.work.tools')}>
      <div className="leaf-switch"><Switch label={t('settings.work.goals')} hint={t('settings.work.goalsNote')} on={values.goals} onChange={(goals) => change({ set: { goals } })} /></div>
      <div className="leaf-switch"><Switch label={t('settings.work.holds')} hint={t('settings.work.holdsNote')} on={values.holds} onChange={(holds) => change({ set: { holds } })} /><GiveBack settings={settings} names={['holds']} of={t('settings.work.holds')} /></div>
      <div className="leaf-switch"><Switch label={t('settings.work.surfaces')} hint={t('settings.work.surfacesNote')} on={values.surfaces} onChange={(surfaces) => change({ set: { surfaces } })} /><GiveBack settings={settings} names={['surfaces']} of={t('settings.work.surfaces')} /></div>
    </Part>
  );
}

const inOrder: SkillId[] = ['lean', 'land', 'read-again', 'try-it', 'explain'];

function Skills({ settings }: { settings: Here }) {
  const { answer: { values, skills }, change } = settings;
  const sum = skills.reduce((all, { id, tokens }) => all + (values.skills[id] ? tokens : 0), 0);
  return (
    <Part name={t('settings.work.skills')} note={upperFirst(facts(t('settings.work.skillsNote'), t('settings.work.skillsOn', { tokens: sum })))}>
      {inOrder.map((id) => {
        const { tokens = 0, replacedBy = null, edited } = skills.find((skill) => skill.id === id) ?? {};
        const name = t(`settings.work.skill.${id}.name`);
        return (
          <div key={id} className="skill">
            <Switch
              label={edited && !replacedBy ? t('settings.work.skillEdited', { name }) : name}
              hint={replacedBy ? t('settings.work.replacedBy', { path: replacedBy }) : t(`settings.work.skill.${id}.does`)}
              on={values.skills[id] ?? false}
              onChange={(on) => change((now) => ({ set: { skills: { ...now.skills, [id]: on } } }))}
            />
            <span className="skill-end">
              <output>{number(tokens)}</output>
              {edited !== undefined && !replacedBy && <Button kind="bare" icon={Pencil} hint={t('desk.commands.change', { name })} onPress={() => open('work', id)} />}
            </span>
          </div>
        );
      })}
    </Part>
  );
}

function Provider({ agent, delegation, onChange }: { agent: Agent; delegation: Way['delegation']; onChange: (how: (delegation: Way['delegation']) => Way['delegation']) => void }) {
  const { id, label, models, installed, signedIn, state } = agent;
  const mine = delegation.providers.find(({ adapter }) => adapter === id);
  const others = (now: Way['delegation']) => now.providers.filter(({ adapter }) => adapter !== id);
  const allow = (upTo: string | null, atOnce = mine?.atOnce) => onChange((now) => ({ ...now, providers: [...others(now), { adapter: id, upTo, ...(atOnce !== undefined && { atOnce }) }] }));
  // Without a limit of all together, one provider can still be held to a few.
  const most = delegation.atOnce ?? 8;
  const atOnce = mine?.atOnce === undefined ? delegation.atOnce : Math.min(mine.atOnce, most);
  const shown = atOnce === null ? t('settings.work.noLimit') : number(atOnce);
  const hold = (count?: number) => onChange((now) => ({ ...now, providers: [...others(now), { adapter: id, upTo: mine!.upTo, ...(count !== undefined && { atOnce: count }) }] }));
  const lead = <Logo of={id} />;
  if (!installed && state === 'known') return null;
  if (signedIn === false) return <Line lead={lead} name={label} note={t('settings.work.notSignedIn')}><a className="leaf-link" href={addressOf({ view: 'settings', page: `agent-${id}` })}>{t('settings.work.toSignIn')}</a></Line>;
  return (
    <div className="provider">
      {lead}
      <Switch label={label} on={mine !== undefined} onChange={(on) => (on ? allow(null) : onChange((now) => ({ ...now, providers: others(now) })))} />
      {mine && (models.length > 0 || most > 1) && (
        <span className="provider-most">
          {models.length > 0 && <><small>{t('settings.work.upTo')}</small><Menu
            button={<Button opens label={models.find((model) => model.id === mine.upTo)?.label ?? mine.upTo ?? t('settings.work.anyModel')} />}
            items={[
              { label: t('settings.work.anyModel'), on: mine.upTo === null, onPress: () => allow(null) },
              ...models.toSorted((a, b) => b.rank - a.rank).map((model) => ({ label: model.label, on: model.id === mine.upTo, onPress: () => allow(model.id) })),
            ]}
            find={models.length > 9}
          /></>}
          {most > 1 && <Menu
            button={<Button opens label={shown} hint={t('settings.work.atOnce')} />}
            // As many as of all together is no limit of its own.
            items={[
              ...(delegation.atOnce === null ? [{ label: t('settings.work.noLimit'), on: atOnce === null, onPress: () => hold() }] : []),
              ...Array.from({ length: most }, (_, index) => index + 1).map((count) => ({ label: number(count), on: count === atOnce, onPress: () => hold(count === delegation.atOnce ? undefined : count) })),
            ]}
          />}
        </span>
      )}
    </div>
  );
}

/** Whom agents may call, and how many at once. */
function Delegation({ settings: { answer: { values: { delegation }, helpersLeftOn }, change } }: { settings: Here }) {
  const { value } = useAgents();
  const set = (how: (now: Way['delegation']) => Way['delegation']) => change((now) => ({ set: { delegation: how(now.delegation) } }));
  /** "Chosen" means nothing until one is: the list is there at once, and the first one switched on makes it so. The last one off ends it (`over`), and the list stays for another one. */
  const [choosing, setChoosing] = useState<'now' | 'over' | null>(null);
  const how = choosing === 'now' ? 'chosen' : delegation.how;
  const choose = (next: (now: Way['delegation']) => Way['delegation']) => {
    setChoosing(next(delegation).providers.length === 0 ? 'over' : 'now');
    return set((now) => {
      const { providers, ...rest } = next(now);
      return { ...rest, providers, how: providers.length > 0 ? 'chosen' : now.how === 'chosen' ? 'off' : now.how };
    });
  };
  return (
    <Part name={t('settings.homes.subagents')}>
      <Line name={t('settings.work.delegation')} note={t('settings.work.needsDelegation')}>
        <Choice
          name={t('settings.work.delegation')}
          value={how}
          options={(['off', 'same', 'any', 'chosen'] as const).map((one) => ({ value: one, label: t(`settings.work.how.${one}`) }))}
          onChange={(next) => {
            setChoosing(next === 'chosen' ? 'now' : null);
            if (next !== 'chosen' || delegation.providers.length > 0) set((now) => ({ ...now, how: next }));
          }}
        />
      </Line>
      {(how === 'chosen' || choosing !== null) && value?.agents.filter(({ installed, isMet }) => installed && isMet !== false).map((agent) => <Provider key={agent.id} agent={agent} delegation={delegation} onChange={choose} />)}
      {delegation.how !== 'off' && (
        <Line name={t('settings.work.atOnce')}>
          <Menu
            button={<Button opens label={delegation.atOnce === null ? t('settings.work.noLimit') : number(delegation.atOnce)} />}
            items={[null, 'line' as const, 1, 2, 3, 4, 5, 6, 7, 8].map((atOnce) => (atOnce === 'line' ? atOnce : { label: atOnce === null ? t('settings.work.noLimit') : number(atOnce), on: atOnce === delegation.atOnce, onPress: () => set((now) => ({ ...now, atOnce })) }))}
          />
        </Line>
      )}
      {helpersLeftOn.length > 0 && <Notice level="info">{t('settings.work.leftOn', { agents: helpersLeftOn })}</Notice>}
    </Part>
  );
}

/** How subagents stand to who has called them. */
function Between({ settings: { answer: { values, all }, change } }: { settings: Here }) {
  const holdsLayers = useAgents().value?.agents.filter(({ installed, abilities }) => installed && abilities.layers).map(({ label }) => label) ?? [];
  const { delegation } = values;
  const set = (part: Partial<Way['delegation']>) => change((now) => ({ set: { delegation: { ...now.delegation, ...part } } }));
  const layers = delegation.layers ?? standardLayers;
  if (delegation.how === 'off') return null;
  return (
    <Part name={t('settings.homes.subagents')}>
      <div className="leaf-switch">
        <Switch label={t('settings.work.parentAllows')} hint={t('settings.work.parentAllowsNote')} on={delegation.parentAllows ?? false} onChange={(parentAllows) => set({ parentAllows })} />
      </div>
      {/* One for all projects, so it stands where all of them are meant. */}
      {all === null && (
        <div className="leaf-switch">
          <Switch label={t('settings.chat.helpers')} hint={t('settings.chat.helpersNote')} on={values.helpersOnStop === 'stop'} onChange={(isOn) => change({ set: { helpersOnStop: isOn ? 'stop' : 'leave' } })} />
        </div>
      )}
      {holdsLayers.length > 0 && (
        <Line name={t('settings.work.layers')} note={t('settings.work.layersNote', { agents: holdsLayers })}>
          <Menu button={<Button opens label={number(layers)} />} items={Array.from({ length: mostLayers }, (_, before) => before + 1).map((count) => ({ label: number(count), on: count === layers, onPress: () => set({ layers: count }) }))} />
        </Line>
      )}
    </Part>
  );
}

/** Minutes, or the next morning. */
const waits = { never: null, '10': 10, '60': 60, morning: 'morning' } as const satisfies Record<string, Way['goOnAfter']>;
type Wait = keyof typeof waits;

/** When agents stop and ask, and when they go on without an answer. */
function Caps({ settings }: { settings: Here }) {
  const { answer: { values: { caps, goOnAfter } }, change } = settings;
  const cap = (of: 'goal' | 'chat', note: string) => (
    <Line name={t(of === 'goal' ? 'settings.work.perGoal' : 'settings.work.perChat')} note={note}>
      <CapMenu none={t('settings.work.never')} value={caps[of]} onChange={(at) => void change((now) => ({ set: { caps: { ...now.caps, [of]: at } } }))} />
    </Line>
  );
  const labels: Record<Wait, string> = { never: t('settings.work.goOnNever'), '10': duration(10 * 60_000), '60': duration(60 * 60_000), morning: t('settings.work.morning') };
  const wait = goOnAfter === null ? 'never' : (String(goOnAfter) as Wait);
  return (
    <Part name={t('settings.work.stop')} aside={<AsAll settings={settings} names={['caps', 'goOnAfter']} of={t('settings.work.stop')} />}>
      {cap('goal', t('settings.work.stopNote'))}
      {cap('chat', t('settings.work.perChatNote'))}
      <Line name={t('settings.work.goOn')} note={t('settings.work.goOnNote')}>
        <Menu
          // One that was set elsewhere to another number of minutes is said as it is.
          button={<Button opens label={labels[wait] ?? duration(Number(wait) * 60_000)} />}
          items={(['never', '10', '60', 'morning'] as const).map((one) => ({ label: labels[one], on: one === wait, onPress: () => change({ set: { goOnAfter: waits[one] } }) }))}
        />
      </Line>
    </Part>
  );
}

/** So many goals that climbed are worth a word. */
const enough = 5;
/** What little effort first has come to here. Nothing of it is said before it was measured. */
function WorthLine({ worth: { unit, low, before }, isOn, onOff }: { worth: Worth; isOn: boolean; onOff: () => void }) {
  if (low.goals < enough) return null;
  const said = (value: number) => (unit === 'share' ? share(value) : short(value));
  const isKnown = low.median !== null && before.median !== null;
  return (
    <div className="leaf-sum">
      <p>{t('settings.work.worth.through', { first: low.first, count: low.goals })}</p>
      <p>{isKnown
        ? t(unit === 'share' ? 'settings.work.worth.both' : 'settings.work.worth.tokens', { low: said(low.median!), before: said(before.median!), effort: before.effort ? effortWord(before.effort) : t('box.ownEffort') })
        : t('settings.work.worth.few', { low: low.goals, before: before.goals })}</p>
      {/* A tenth less is the least that is more than chance. */}
      {isKnown && low.median! > 0.9 * before.median! && <p>{t('settings.work.worth.not')} {isOn && <Button kind="bare" label={t('settings.work.worth.off')} onPress={onOff} />}</p>}
    </div>
  );
}

function Effort({ settings }: { settings: Here }) {
  const { answer: { values: { climbs }, worth }, change } = settings;
  return (
    <Part name={t('settings.work.effort')} aside={<AsAll settings={settings} names={['climbs']} of={t('settings.work.effort')} />}>
      <div className="leaf-switch"><Switch label={t('box.asMuch')} hint={t('settings.work.climbsNote')} on={climbs} onChange={(on) => change({ set: { climbs: on } })} /></div>
      {worth && <WorthLine worth={worth} isOn={climbs} onOff={() => void change({ set: { climbs: false } })} />}
    </Part>
  );
}

export function HowItWorks({ at }: { at?: string }) {
  const skill = inOrder.find((id) => id === at);
  if (at?.startsWith(ofChat)) return <ChatWorkflow key={at} of={at.slice(ofChat.length)} />;
  return skill ? <BuiltInSkill id={skill} /> : at && at !== settingUp ? <WorkflowPage key={at} id={at} /> : <AllOfIt isSettingUp={at === settingUp} />;
}

function AllOfIt({ isSettingUp }: { isSettingUp: boolean }) {
  const [scope] = useScope();
  const settings = useSettings(scope);
  const here = settings.answer && ({ ...settings, answer: settings.answer } satisfies Here);
  return (
    <Leaf name={t('settings.work.name')} scope="settings.onlyHere" note={t('settings.work.from')}>
      {here && (
        <>
          <Levels settings={here} isSettingUp={isSettingUp} />
          {isSettingUp && !here.answer.values.workflows.some(({ planned }) => planned) && <PlanSetup here={here} namesTaken={namesTaken} />}
          <Caps settings={here} />
          <Delegation settings={here} />
          <Skills settings={here} />
          <Tools settings={here} />
          <Advanced about={[t('settings.work.effort'), t('settings.homes.subagents')]} holds={['settings.work.effort', 'box.asMuch', 'settings.work.parentAllows', 'settings.chat.helpers', 'settings.work.layers']}>
            <Effort settings={here} />
            <Between settings={here} />
          </Advanced>
          <MovedBy settings={here} />
        </>
      )}
      <Troubles settings={settings} />
    </Leaf>
  );
}
