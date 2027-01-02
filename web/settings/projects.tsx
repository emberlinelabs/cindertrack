import { ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { isBranchName, portName, usualBranch } from '../../protocol/git.ts';
import type { Landing } from '../../protocol/goals.ts';
import { machineOf } from '../../protocol/machines.ts';
import type { Agent } from '../../protocol/services.ts';
import type { ProjectLine } from '../../protocol/wire.ts';
import { TrustSchema } from '../../protocol/trust.ts';
import { visible } from '../../protocol/visible.ts';
import { accountsIn } from '../chat/models.ts';
import { BrowserSwitches } from '../browser/switches.tsx';
import { addressOf, go, usePlace } from '../frame/place.ts';
import { answersChanged, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { isLoose } from '../live/loose.ts';
import { useMachines } from '../live/machines.ts';
import { useLists } from '../live/use-store.ts';
import { wayTo } from '../panels/ask-core.ts';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Fold } from '../parts/fold.tsx';
import { Logo } from '../parts/logo.tsx';
import { Menu } from '../parts/menu.tsx';
import { ProjectMark } from '../parts/project-mark.tsx';
import { Row } from '../parts/row.tsx';
import { Switch } from '../parts/switch.tsx';
import { FolderPicker } from '../start/folder-picker.tsx';
import { facts, number, t, type WordKey } from '../words/words.ts';
import { AccountLine } from './accounts.tsx';
import { useAgents, useSettings, type SettingsHere } from './ask.ts';
import { AlonePart } from './alone.tsx';
import { FindField, hrefOf, Inner, Missing, open, pageOf, plain } from './desk/shared.tsx';
import { EnvironmentPart } from './environment.tsx';
import { putAway, renameProject } from '../list/project-acts.ts';
import { useNear } from '../list/project-picker.tsx';
import { GoneProjects } from './gone-projects.tsx';
import { IdentityPart } from './identity.tsx';
import { Advanced, AsAll, GiveBack, HoldsHere, Leaf, Line, Part, TextLine, Troubles, useAttempt } from './pieces.tsx';
import { ServersPart } from './servers.tsx';

/** What stands in the address for that which holds for all of them. */
const all = 'all';
/** With more there is a field to find one in. */
const few = 10;

/** The projects; `at`: one of them by its id, on a page of its own, or `all`. */
export function Projects({ at }: { at?: string }) {
  const place = usePlace();
  // An address from the time when all of them shared one page.
  const old = at === undefined && place.view === 'settings' ? place.project : undefined;
  useEffect(() => { if (old !== undefined) go({ view: 'settings', page: pageOf('projects', old) }, { replace: true }); }, [old]);
  if (old !== undefined) return null;
  return at === undefined ? <AllProjects /> : at === all ? <ForAll /> : <OneProject key={at} id={at} />;
}

function AllProjects() {
  const projects = useLists().projects.filter(({ missing }) => !missing);
  const machines = useMachines();
  const { near, older } = useNear(projects);
  const [typed, setTyped] = useState('');
  const [isAdding, setAdding] = useState(false);
  const [showsOlder, setShowsOlder] = useState(false);
  const wanted = plain(typed.trim());
  const rowOf = (project: ProjectLine) => (
    <Row
      key={project.id} lead={<ProjectMark of={project} />} name={project.name} href={hrefOf('projects', project.id)} under={<bdi dir="ltr">{project.path}</bdi>}
      end={<>{machines.find(({ id }) => id === machineOf(project.id))?.name}<ChevronRight /></>}
    />
  );
  const found = projects.filter(({ name, path }) => plain(`${name} ${path}`).includes(wanted));
  return (
    <Leaf name={t('settings.projects.name')}>
      <Part
        name={t('settings.projects.list')} onAdd={() => setAdding(true)} none={projects.length === 0 && t('settings.projects.none')}
        picker={isAdding && <FolderPicker onChosen={({ id }) => open('projects', id)} onClose={() => setAdding(false)} />}
      >
        {projects.length > few && <FindField label={t('list.findProject')} value={typed} onChange={setTyped} />}
        {(wanted ? found : near).map(rowOf)}
        {wanted && found.length === 0 && <p className="desk-empty">{t('desk.nothingFound', { words: typed.trim() })}</p>}
        {!wanted && older.length > 0 && <Fold name={t('list.olderProjects')} sum={number(older.length)} open={showsOlder} onOpen={setShowsOlder}>{older.map(rowOf)}</Fold>}
      </Part>
      <Part><Row name={t('settings.projects.forAll')} under={<span>{t('settings.projects.forAllNote')}</span>} href={hrefOf('projects', all)} end={<ChevronRight />} /></Part>
      <GoneProjects />
    </Leaf>
  );
}

function ForAll() {
  const settings = useSettings(null);
  return (
    <Inner page="projects" back={t('settings.projects.name')} name={t('settings.projects.forAll')} note={t('settings.projects.forAllNote')}>
      {settings.answer && <><LandingPart settings={settings} /><ChecksPart settings={settings} /><TreesPart settings={settings} /></>}
      <Troubles settings={settings} />
    </Inner>
  );
}

const rare: WordKey[] = [
  'settings.projects.trees', 'settings.projects.treesIn', 'settings.projects.branchNames', 'settings.projects.setup', 'settings.projects.cleanup', 'settings.git.name', 'settings.git.author', 'settings.git.email', 'settings.git.account',
  'frame.browser', 'browser.keepsCookies', 'settings.env.name',
];

/** What belongs to a project: what agents may do there, how its code lands, what tests it, where it lies. */
function OneProject({ id }: { id: string }) {
  const project = useLists().projects.find((one) => one.id === id);
  const settings = useSettings(id);
  const { value: agents } = useAgents(id);
  const { trouble, attempt } = useAttempt();
  const leaving = useAttempt();
  const back = t('settings.projects.name');
  if (!project) return <Missing page="projects" back={back} name={id} />;
  const several = agents?.agents.filter((agent) => accountsIn(agent).length > 0) ?? [];
  const isOurs = isLoose(id);
  const leave = async () => { if (await leaving.attempt(() => putAway([project]))) go({ view: 'settings', page: 'projects' }, { replace: true }); };
  return (
    <Inner page="projects" back={back} name={project.name} note={<><span><HoldsHere project={id} /></span> <a className="leaf-link" href={addressOf({ view: 'settings', page: pageOf('projects', all) })}>{t('settings.projects.forAll')}</a></>}>
      <Part>
        {!isOurs && <TextLine label={t('settings.projects.label')} value={project.name} onKeep={(name) => (name === '' ? null : attempt(() => renameProject(id, name)))} />}
        <Line name={t('settings.projects.folder')} note={project.missing ? t('settings.projects.gone') : undefined}><bdi className="leaf-path"><code>{project.path}</code></bdi></Line>
        {trouble}
      </Part>
      <Part name={t('settings.projects.may')} note={t('settings.projects.mayNote')}>
        {agents?.agents.filter(({ installed, signedIn, isMet }) => installed && signedIn !== false && isMet !== false).map((agent) => <May key={agent.id} agent={agent} project={id} />)}
      </Part>
      {several.length > 0 && <Part name={t('settings.agent.account')} note={t('settings.projects.mayNote')}>{several.map((agent) => <AccountLine key={agent.id} agent={agent} project={id} />)}</Part>}
      {settings.answer && <><LandingPart settings={settings} /><AlonePart project={id} settings={settings} /><ChecksPart settings={settings} /></>}
      <ServersPart project={id} />
      <Advanced about={[t('settings.projects.trees'), !project.missing && t('settings.git.name'), t('settings.env.name')]} holds={rare}>
        {settings.answer && <TreesPart settings={settings} project={project} />}
        {!project.missing && <IdentityPart project={id} />}
        <Part name={t('frame.browser')}><BrowserSwitches projectId={id} /></Part>
        <EnvironmentPart of={{ project: id }} />
      </Advanced>
      {!isOurs && (
        <Part>
          <Line name={t('settings.projects.archive')} note={t('settings.projects.awayNote')}><Button label={t('settings.projects.putAway')} hint={t('settings.projects.putAwayOf', { project: project.name })} onPress={leave} /></Line>
          {leaving.trouble}
        </Part>
      )}
      <Troubles settings={settings} />
    </Inner>
  );
}

/** Where this project differs from what the page of the agent says for all. */
function May({ agent: { id, label, abilities, start, chosen }, project }: { agent: Agent; project: string }) {
  const own = chosen.project?.permission ?? null;
  const { trouble, attempt } = useAttempt();
  const keep = (permission: Agent['start']['permission'] | null) => void attempt(async () => {
    await ask(z.unknown(), `/api/agents/${encodeURIComponent(id)}/start`, { method: 'POST', body: { permission, project } });
    answersChanged(['agents']);
  });
  return (
    <>
      <Line lead={<Logo of={id} />} name={label} note={own ? t('settings.source.own') : chosen.all.permission ? t('settings.source.all') : undefined}>
        <Menu
          button={<Button opens label={t(`box.permissions.${start.permission}`)} />}
          items={[
            ...(own ? [{ label: t('settings.asAll'), on: false, onPress: () => keep(null) }, 'line' as const] : []),
            ...abilities.permissions.map((permission) => ({ label: t(`box.permissions.${permission}`), on: permission === start.permission, onPress: () => keep(permission) })),
          ]}
        />
      </Line>
      {trouble}
    </>
  );
}

function LandingPart({ settings }: { settings: SettingsHere }) {
  const { answer, change } = settings;
  const { landing, creditLines } = answer!.values;
  const land = (part: Partial<Landing>) => change(({ landing: now }) => ({ set: { landing: { ...now, ...part } } }));
  return (
    <Part name={t('settings.projects.landing')} aside={<AsAll settings={settings} names={['landing']} of={t('settings.projects.landing')} />}>
      <Line name={t('settings.projects.ready')}>
        <Choice name={t('settings.projects.ready')} value={landing.how} options={(['merge', 'merge-push', 'commit', 'pull-request'] as const).map((how) => ({ value: how, label: t(`settings.projects.how.${how}`) }))} onChange={(how) => land({ how })} />
      </Line>
      {/* Behind the choice: over it, it would push away what was just pressed. */}
      {landing.how === 'merge' && <p className="leaf-sum">{t('settings.projects.mergeNote')}</p>}
      {landing.how !== 'commit' && <TextLine label={t('settings.projects.into')} note={t('settings.projects.intoNote')} value={landing.into ?? ''} faultOf={(into) => (into === '' || isBranchName(into) ? undefined : t('settings.projects.noBranch'))} onKeep={(into) => land({ into: into || null })} />}
      {(landing.how === 'merge' || landing.how === 'merge-push') && <TextLine label={t('settings.projects.after')} value={landing.after ?? ''} onKeep={(after) => land({ after: after || null })} />}
      <Line name={t('goal.committer')} note={t('settings.projects.committerNote')}>
        <Choice name={t('goal.committer')} value={landing.commits ?? 'agent'} options={[{ value: 'app', label: t('goal.appCommits') }, { value: 'agent', label: t('settings.projects.agentCommits') }]} onChange={(commits) => land({ commits })} />
      </Line>
      <div className="leaf-switch">
        <Switch label={t('settings.projects.credits')} hint={t('settings.projects.creditsNote')} on={creditLines} onChange={(on) => change({ set: { creditLines: on } })} />
        <GiveBack settings={settings} names={['creditLines']} of={t('settings.projects.credits')} />
      </div>
    </Part>
  );
}

function ChecksPart({ settings }: { settings: SettingsHere }) {
  const { answer, change } = settings;
  const { tests, checkMinutes } = answer!.values;
  return (
    <Part name={t('settings.projects.commands')} aside={<AsAll settings={settings} names={['tests', 'checkMinutes']} of={t('settings.projects.commands')} />}>
      <TextLine label={t('settings.projects.tests')} note={t('settings.projects.testsNote')} value={tests ?? ''} onKeep={(command) => change({ set: { tests: command || null } })} />
      <TextLine
        label={t('settings.projects.minutes')} kind="number" step={5} least={1} most={240} unit={t('settings.projects.minutesUnit')} value={String(checkMinutes)}
        faultOf={(minutes) => (/^\d+$/.test(minutes) && Number(minutes) >= 1 && Number(minutes) <= 240 ? undefined : t('settings.wholeFrom', { least: 1, most: 240 }))}
        onKeep={(minutes) => change({ set: { checkMinutes: Number(minutes) } })}
      />
    </Part>
  );
}

/** Where worktrees are made and how they are called; in a project also what makes one ready, and what tidies up before it goes. */
function TreesPart({ settings, project }: { settings: SettingsHere; project?: ProjectLine }) {
  const { answer, change } = settings;
  const { treesIn, branchNames } = answer!.values;
  return (
    <Part name={t('settings.projects.trees')} note={t('settings.projects.port', { name: portName })} aside={<AsAll settings={settings} names={['treesIn', 'branchNames']} of={t('settings.projects.trees')} />}>
      <TextLine label={t('settings.projects.treesIn')} note={t('settings.projects.treesInNote')} value={treesIn} onKeep={(folder) => change({ set: { treesIn: folder } })} />
      <TextLine label={t('settings.projects.branchNames')} note={t('settings.projects.branchNamesNote', { example: '{name}', type: '{type}' })} value={branchNames} onKeep={(names) => change({ set: { branchNames: names || usualBranch } })} />
      {project && !isLoose(project.id) && <><StepLine step="setup" project={project} settings={settings} /><StepLine step="cleanup" project={project} settings={settings} /></>}
    </Part>
  );
}

/** A command for the worktrees of a project: the person's own, else the one that comes with the repository. */
function StepLine({ step, project, settings: { answer, change } }: { step: 'setup' | 'cleanup'; project: ProjectLine; settings: SettingsHere }) {
  const { value: trust } = useAnswer(TrustSchema, wayTo({ projectId: project.id }, 'trust'));
  const value = answer!.values[step] ?? '';
  const brought = value === '' ? trust?.brought.find((one) => one.step === step)?.runs : undefined;
  return <TextLine label={t(`settings.projects.${step}`)} note={brought ? t('settings.projects.brings', { command: visible(brought) }) : t(`settings.projects.${step}Note`)} value={value} onKeep={(command) => change({ set: { [step]: command || null } })} />;
}
