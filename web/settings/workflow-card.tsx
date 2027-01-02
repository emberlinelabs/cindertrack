import { Bot, Bug, CloudUpload, Eye, FolderGit2, Gauge, GitBranch, GitMerge, GitPullRequest, Hammer, ListChecks, MessageCircleQuestion, MessagesSquare, RotateCcw, Split, Terminal, Users, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { agentsIn, type Agent, type Agents } from '../../protocol/services.ts';
import type { Step, StepAgent } from '../../protocol/workflows.ts';
import { effortsOf, effortWord, nameOfChosen } from '../chat/models.ts';
import { Logo } from '../parts/logo.tsx';
import { facts, number, t } from '../words/words.ts';
import { agentSays, landsAs, usedName } from './workflow-step.tsx';
import type { Kind } from './workflow-tree.ts';

/** A card of the flow: its name, and under it the thing itself, so that one sees what a step does before one reads it. */

/** What is done at a place of the flow. Its sign and, in the sheet, its colour are the same wherever it stands. */
export type Role = Kind | 'work' | 'plan' | 'build' | 'read' | 'try';
export const icons: Record<Role, LucideIcon> = { work: Bot, plan: ListChecks, build: Hammer, run: Terminal, measure: Gauge, check: Users, read: Eye, try: Bug, ask: MessageCircleQuestion, branch: Split, land: GitMerge };
export function Sign({ of }: { of: Role }) {
  const Icon = icons[of];
  return <span className="workflow-sign"><Icon /></span>;
}

export interface Face {
  of: Role; name: string; by: 'app' | 'agent' | 'you' | 'alone' | null;
  /** What it does, in words, where nobody has to be named for it. */
  note?: string | undefined;
  /** What happens where it fails. `tries`: a sign with how often it is given back takes its place. */
  more?: string | undefined; tries?: number | undefined;
  /** What it is told to use, and what else is asked of it. */
  uses?: string[]; wants?: string | false; children?: ReactNode;
}

/** `isStill`: there is nothing to press on it. `isOpen` left out: a press does something else than to show its settings. */
export function Card({ of, name, by, note, more, tries, uses = [], wants, children, isStill, isOpen, onPress }: Face & { isStill?: boolean; isOpen?: boolean; onPress?: () => void }) {
  const isShort = tries !== undefined;
  const inside = (
    <>
      <span className="workflow-head">
        <Sign of={of} />
        <span className="workflow-name"><b>{name}</b>{by ? <small>{t(`settings.flow.by.${by}`)}</small> : note && <small>{note}</small>}</span>
        {isShort && <small className="tries" title={more}><RotateCcw /><span aria-hidden="true">{number(tries)}×</span><span className="sr-only">{more}</span></small>}
      </span>
      {children && (
        <span className="workflow-shows">
          {children}
          {(uses.length > 0 || wants) && <span className="workflow-uses">{uses.length > 0 && <span className="sr-only">{t('settings.flow.must')}</span>}{uses.map((one) => <bdi key={one}>{usedName(one)}</bdi>)}{wants && <bdi>{wants}</bdi>}</span>}
          {more && !isShort && <small>{more}</small>}
        </span>
      )}
    </>
  );
  if (isStill) return <div className="workflow-card" data-of={of}>{inside}</div>;
  return <button type="button" className="workflow-card" data-of={of} aria-pressed={isOpen} onClick={onPress}>{inside}</button>;
}

/** What a step does, drawn as what it is. */
export function Shows({ step, agents, presets }: { step: Exclude<Step, { kind: 'branch' }> } & Pick<Agents, 'agents' | 'presets'>): ReactNode {
  switch (step.kind) {
    case 'run': return <span className="workflow-command">{step.command === null ? <span>{t('settings.flow.does.run')}</span> : <code title={step.command}>{step.command}</code>}</span>;
    case 'measure': return <><span className="workflow-number" dir="ltr">{step.target}</span><code className="workflow-measured" title={step.command}>{step.command}</code></>;
    case 'check': {
      const preset = step.agents || step.who === null ? undefined : presets.find(({ slug }) => slug === step.who);
      return <Team agents={agents} team={step.agents ?? (preset ? agentsIn(preset) : [])} called={step.agents ? undefined : step.who === null ? t('settings.flow.anyAgent') : `@${step.who}`} />;
    }
    case 'ask': return <><bdi className="workflow-question">{step.question}</bdi><span className="workflow-answers" aria-hidden="true"><i>{t('settings.flow.answers.yes')}</i><i>{t('settings.flow.answers.no')}</i></span></>;
    case 'land': return <><span className="workflow-goes">{[GitBranch, ...goes[step.how ?? 'project']].map((Icon, at) => <i key={at}><Icon /></i>)}</span><span>{landsAs(step.how)}</span></>;
  }
}
const goes: Record<'project' | NonNullable<Extract<Step, { kind: 'land' }>['how']>, LucideIcon[]> = {
  project: [FolderGit2], alone: [GitMerge], merge: [GitMerge], 'merge-push': [GitMerge, CloudUpload], 'pull-request': [GitPullRequest],
};

/** Whoever works: the agent of the chat, or the one the workflow brings. */
export const Worker = ({ agent, agents }: { agent: StepAgent | undefined; agents: Agent[] }) => <Team agents={agents} team={agent ? [agent] : []} called={agent ? undefined : t('settings.flow.asChat')} seat={MessagesSquare} />;

/** Those who write the code. `null`: a place for which no model is chosen yet. */
export function Builders({ builders, agents }: { builders: (StepAgent | null)[]; agents: Agent[] }) {
  const team = builders.filter((one) => one !== null);
  return <><Team agents={agents} team={team} called={team.length === 0 ? t('settings.flow.chooseModel') : undefined} />{team.length > 0 && team.length < builders.length && <small>{t('settings.flow.toChoose', { count: builders.length - team.length })}</small>}</>;
}

/** The marks of those who do it, with the model of each. Where nobody is named there is an empty seat (`seat`). */
function Team({ team, called, agents, seat: Seat = Bot }: { team: StepAgent[]; called: string | undefined; agents: Agent[]; seat?: LucideIcon }) {
  const names = team.map((one) => nameOfChosen(one, agents));
  const only = team.length === 1 ? team[0] : undefined;
  return (
    <span className="workflow-team" title={team.map((one) => agentSays(one, agents)).join('\n') || undefined}>
      <span className="marks">{team.length === 0 ? <i><Seat /></i> : team.map(({ adapter }, at) => <Logo key={at} of={adapter} size={18} />)}</span>
      <span>
        <bdi>{called ?? (only ? names[0] : t('flow.agents', { count: team.length }))}</bdi>
        {only && <Effort one={only} agents={agents} />}
        {names.length > 0 && (called || !only) && <small>{facts(...names)}</small>}
      </span>
    </span>
  );
}

/** How hard it thinks: so many steps of those its model has. */
function Effort({ one: { adapter, model, effort }, agents }: { one: StepAgent; agents: Agent[] }) {
  if (effort === null) return null;
  const steps = effortsOf(agents.find(({ id }) => id === adapter), model).filter((step) => step !== 'none');
  return <span className="workflow-effort">{steps.map((step, at) => <i key={step} data-on={at <= steps.indexOf(effort) || undefined} />)}<span className="sr-only">{effortWord(effort)}</span></span>;
}
