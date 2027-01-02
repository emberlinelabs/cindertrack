import { FileDiff, Folder, FolderGit2, Folders, Gauge, GitBranch, Monitor, ShieldCheck, SquarePen, SquareTerminal } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import type { Level } from '../../protocol/goals.ts';
import type { PullList } from '../../protocol/pulls.ts';
import { HouseSchema, ProjectsSchema, ProjectStateSchema, SettingsChangedSchema, SettingsSchema } from '../../protocol/services.ts';
import { Own } from '../frame/own.tsx';
import { Piece } from '../frame/pieces.tsx';
import { layWorkflowOf } from '../frame/laid-for.ts';
import { go, settingUp } from '../frame/place.ts';
import { Talk } from '../frame/shell.tsx';
import { useDevice } from '../frame/device.ts';
import { useKept } from '../frame/kept.ts';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { machineOf, type Machine } from '../../protocol/machines.ts';
import { ask } from '../live/ask.ts';
import { idOfNew } from '../live/not-yet.ts';
import { isLoose, projectName } from '../live/loose.ts';
import { useMachineOf, useMachines, useOverSsh } from '../live/machines.ts';
import { useLists } from '../live/use-store.ts';
import { useAsked } from '../live/use-asked.ts';
import { askCore, wayTo } from '../panels/ask-core.ts';
import { Button } from '../parts/button.tsx';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { Mark } from '../parts/mark.tsx';
import { Notice } from '../parts/notice.tsx';
import { ProjectMark, type Marked } from '../parts/project-mark.tsx';
import { useIsGoal, useLevel, useWorkflow, writeDraft } from '../chat/draft.ts';
import { Pick } from '../chat/pick.tsx';
import { useTrust } from '../chat/trust.ts';
import { ago, facts, share, t, upperFirst } from '../words/words.ts';
import { AwayNotice, MachineNotice } from './away.tsx';
import { BeginAs } from './begin-as.tsx';
import { beginIn, usePicking } from './begin-in.tsx';
import { FolderChips } from './folder-chips.tsx';
import { FolderPicker, short } from './folder-picker.tsx';
import { Home, type HomeId } from './homes/homes.tsx';
import { livingOf, type Living } from './homes/living.ts';
import './start.css';

const levels: Level[] = ['plain', 'saver', 'balanced', 'thorough'];
/** The pages with a row of the project's own tools under the box; on the bench they lie beside it, on the others the picture is all there is. */
const withTools: (HomeId | undefined)[] = ['forge', 'track', 'bend', undefined];
type Shown = Marked & { path?: string; lastAt?: number | null };

/** A new chat: the project it begins in, the box, and behind them the picture that was chosen. */
export function NewChat({ projectId }: { projectId: string | undefined }) {
  const { value: known, error: noProjects, again } = useAnswer(ProjectsSchema, '/api/projects');
  const { value: settings } = useAnswer(SettingsSchema, '/api/settings');
  const [last, setLast] = useDevice<string | null>('last-project', null);
  const machines = useMachines();
  const lists = useLists();
  const living = useMemo(() => livingOf(lists.chats), [lists.chats]);
  const [picking, setPicking] = usePicking();
  const [isAdding, setAdding] = useState(false);
  /** One finder of folders at a time. */
  const addFolder = () => { setPicking(false); setAdding(true); };
  useEffect(() => { if (picking !== false) setAdding(false); }, [picking]);
  // Those of other machines stand in the lists only.
  const projects = [...(known?.projects ?? []), ...lists.projects.filter(({ id }) => machineOf(id) !== null).map((one) => ({ ...one, chats: 0, lastAt: null }))].filter(({ missing }) => !missing);
  // It is chosen only while it is there: another data folder may not have it.
  const looseHere = (lists.loose ?? []).find(({ id }) => id === (projectId ?? last));
  const byUse = projects.toSorted((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0));
  const project: Shown | undefined = looseHere ?? projects.find(({ id }) => id === (projectId ?? last)) ?? byUse[0];
  // Wherever it was chosen, the next new chat begins there again.
  useEffect(() => { if (projectId) setLast(projectId); }, [projectId, setLast]);
  useEffect(() => () => setPicking(false), [setPicking]);
  const of = settings?.values.startScene;
  const isBench = of === 'workbench' && project !== undefined && !isLoose(project.id);
  const overSsh = useOverSsh(project?.id ?? '') !== null;
  return (
    <Talk
      head={<div className="chat-name"><h1>{t('chat.new')}</h1></div>}
      toPanel={project && !isLoose(project.id) ? () => go({ view: 'changes', chatId: idOfNew(project.id) }) : undefined}
    >
      <Home of={of} living={living}>
        <div className="home-page" data-bench={isBench || undefined}>
          <div className="home-hello">
            {/* Where the words go is what the page has to say; pressed, they go to another project. */}
            <h1>{(project ?? known) && (
              <Piece
                is="BeginIn" value={project?.id ?? null} also={project && !overSsh ? [{ label: t('further.menu'), icon: Folders, onPress: addFolder }] : []}
                button={<Button kind="bare" icon={project && <ProjectMark of={project} />} label={project ? projectName(project.id, projects) : t('frame.noProject')} hint={project && t('frame.chooseProject')} opens />}
              />
            )}</h1>
            {isBench && project.path && <code dir="ltr"><Short path={project.path} /></code>}
            {of !== 'workbench' && <Now living={living} />}
            {noProjects && !known && <Notice level="trouble" answers={<Button label={t('state.tryAgain')} onPress={again} />}>{noProjects.message}</Notice>}
          </div>
          {project && <InProject key={project.id} project={project} onAddFolder={addFolder} />}
          {project && !overSsh && <Further key={`further ${project.id}`} projectId={project.id} machine={machines.find((one) => one.id === machineOf(project.id)) ?? null} beside={project.path} isAdding={isAdding} onAdding={setAdding} />}
          {picking !== false && <FolderPicker key={picking?.id} machine={picking} beside={project && machineOf(project.id) === (picking?.id ?? null) ? project.path : undefined} onChosen={({ id }) => { setPicking(false); beginIn(id); }} onClose={() => setPicking(false)} />}
          {project && withTools.includes(of) && !isLoose(project.id) && <Tools projectId={project.id} />}
          {isBench && byUse.length > 1 && (
            <nav className="home-tools" aria-label={t('frame.chooseProject')}>
              {byUse.filter(({ id }) => id !== project.id).slice(0, 3).map((one) => <Button key={one.id} kind="bare" icon={<ProjectMark of={one} />} label={one.name} onPress={() => beginIn(one.id)} />)}
            </nav>
          )}
          {isBench && <Piece is="Bench" key={`bench ${project.id}`} projectId={project.id} />}
          <Own is="AwayCard" />
          {/* Last: a line that comes and goes must not move the box one is about to press in. */}
          <AwayNotice />
          <MachineNotice beside={project?.id ?? ''} />
        </div>
      </Home>
    </Talk>
  );
}

/** Who works or waits longest can be looked at from here, on a phone, where the list is another page. */
function Now({ living }: { living: Living[] }) {
  const { chats, projects } = useLists();
  const first = living.find(({ asks }) => asks) ?? living[0];
  const chat = first && chats.find(({ id }) => id === first.id);
  return first && chat && (
    <span className="on-phone">
      <button type="button" className="home-now" onClick={() => go({ view: 'chat', chatId: chat.id })}>
        <Mark state={first.asks ? 'asks' : 'working'} /><b><bdi>{chat.title}</bdi></b><small><bdi>{projectName(chat.projectId, projects)}</bdi></small>
      </button>
    </span>
  );
}

/** The changes stand last: their number comes later and would push the others aside. */
const tools = [['files', Folder], ['terminal', SquareTerminal], ['changes', FileDiff]] as const;
/** What one looks at in a project before one asks for anything, and how much of it is not committed. */
function Tools({ projectId }: { projectId: string }) {
  const { value: state } = useAsked(ProjectStateSchema, `/api/projects/${encodeURIComponent(projectId)}`);
  return (
    <nav className="home-tools" aria-label={t('frame.panel')}>
      {tools.map(([tool, icon]) => (tool !== 'changes' || state?.repository !== false) && (
        <Button
          key={tool} kind="bare" icon={icon} label={tool === 'changes' && state?.changed ? t('chat.changedFiles', { count: state.changed }) : t(`frame.${tool}`)}
          onPress={() => go({ view: tool, chatId: idOfNew(projectId) })}
        />
      ))}
    </nav>
  );
}

function Short({ path }: { path: string }) {
  const { value: house } = useAnswer(HouseSchema, '/api/house');
  return short(path, house?.computer.home);
}

/** The further folders of the chat that is about to begin here; they stay until another page is loaded. */
const useFurther = (projectId: string) => useKept<string[]>(`further ${projectId}`, []);

function Further({ projectId, machine, beside, isAdding, onAdding }: { projectId: string; machine: Machine | null; beside: string | undefined; isAdding: boolean; onAdding: (is: boolean) => void }) {
  const [folders, setFolders] = useFurther(projectId);
  const { value: house } = useAnswer(HouseSchema, '/api/house');
  return (
    <>
      <FolderChips folders={folders} home={machine ? undefined : house?.computer.home} onRemove={(folder) => setFolders(folders.filter((one) => one !== folder))} />
      {isAdding && <FolderPicker machine={machine} beside={beside} onFolder={(folder) => { setFolders([...new Set([...folders, folder])]); onAdding(false); }} onClose={() => onAdding(false)} />}
    </>
  );
}

function Where({ projectId }: { projectId: string }) {
  const machine = useMachineOf(projectId);
  return machine && <span className="start-branch"><Monitor /><bdi>{machine.name}</bdi></span>;
}

/** The box with branch and how in it: what of it can be chosen, the project says. */
function InProject({ project, onAddFolder }: { project: Shown; onAddFolder: () => void }) {
  const { value: state } = useAsked(ProjectStateSchema, `/api/projects/${encodeURIComponent(project.id)}`);
  const [asked, setWhere] = useDevice<'project' | 'own' | 'there'>('where', 'project');
  // The page of a pull request puts it here too.
  const [from, setFrom] = useKept<BranchName | null>(`new from ${project.id}`, null);
  const [wanted, setFolder] = useKept<string | null>(`new folder ${project.id}`, null);
  const overSsh = useOverSsh(project.id);
  const { value: known } = useAsked(BranchesSchema, state?.repository && !overSsh ? wayTo({ projectId: project.id }, 'git/branches') : null);
  // The branch the project itself is at is no other folder.
  const folders = (known?.branches ?? []).filter((one): one is BranchName & { folder: string } => one.folder !== null && one.name !== state?.branch);
  const there = folders.find(({ folder }) => folder === wanted) ?? folders[0];
  // A folder of its own is a worktree: without a repository there is none, and over ssh alone not yet.
  const where = state?.repository === false || overSsh || (asked === 'there' && !there) ? 'project' : asked;
  const trust = useTrust({ projectId: project.id })?.state;
  const [further] = useFurther(project.id);
  const [isReviewing, setReviewing] = useState(false);
  const branch = state?.repository && (where === 'own' ? <BranchPick projectId={project.id} all={known?.branches ?? []} now={state.branch} from={from} onPick={setFrom} />
    : where === 'there' ? <Menu
        find={folders.length > 10 && t('frame.findBranch')} button={<Button kind="bare" icon={GitBranch} label={there!.name} hint={t('frame.whichFolder')} opens />}
        items={folders.map((one) => ({ label: one.name, fact: one.folder.split('/').at(-1), on: one === there, onPress: () => setFolder(one.folder) }))}
      />
    : state.branch && <span className="start-branch"><GitBranch /><bdi>{state.branch}</bdi></span>);
  const ways = { project: ['inProject', 'inProjectWhy'], own: ['inOwn', 'inOwnWhy'], there: ['inThere', 'inThereWhy'] } as const;
  return (
    <div className="home-box">
      {/* What was opened and read to its end is that of one project. */}
      <Piece is="TrustCard" key={project.id} of={{ projectId: project.id }} isReviewing={isReviewing} onDone={() => setReviewing(false)} />
      <Piece
        is="NewBox" onAddFolder={onAddFolder} projectId={project.id} ownFolder={where !== 'project'} from={where === 'own' ? from?.ref : undefined} folder={where === 'there' ? there!.folder : undefined} folders={further} canSplit={(state?.repository === true && !overSsh) || isLoose(project.id)} onOwnFolder={state?.repository && !overSsh ? (isOwn) => setWhere(isOwn ? 'own' : 'project') : undefined}
        place={<>
          <Where projectId={project.id} />{branch}
          <span className="home-how">
            <BeginAs projectId={project.id} />
            {(trust === 'yes' || trust === 'files') && <Button kind="bare" icon={ShieldCheck} label={t(`trust.state.${trust}`)} hint={t('trust.line')} on={isReviewing} onPress={() => setReviewing(!isReviewing)} />}
            {!overSsh && <LevelMenu key={`level ${project.id}`} projectId={project.id} />}
          </span>
        </>}
        aside={state?.repository !== false && !overSsh && (
          <Pick
            name={t('frame.where')} icon={FolderGit2} now={t(`frame.${ways[where][0]}`)}
            groups={[(['project', 'own', ...(there ? ['there' as const] : [])] as const).map((one) => ({ value: one, label: t(`frame.${ways[one][0]}`), hint: t(`frame.${ways[one][1]}`), isOn: one === where }))]}
            onPick={setWhere}
          />
        )}
      />
      {isLoose(project.id) && <small>{t('loose.where')}</small>}
      {overSsh && <small>{t('hands.lacks', { machine: overSsh.name })}</small>}
    </div>
  );
}

const BranchesSchema = z.object({ branches: z.array(z.object({ ref: z.string(), name: z.string(), remote: z.string().nullable(), at: z.number(), folder: z.string().nullable() })) });
export type BranchName = z.infer<typeof BranchesSchema>['branches'][number];
const fullName = ({ name, remote }: BranchName) => (remote === null ? name : `${remote}/${name}`);
/** So many without a word in the field; and so many are found. */
const mostShown = 30;

/** From which branch or pull request its folder is cut: what is open in the project, if nothing else is chosen. */
function BranchPick({ projectId, all, now, from, onPick }: { projectId: string; all: BranchName[]; now: string | null; from: BranchName | null; onPick: (branch: BranchName | null) => void }) {
  // What chats have made for themselves comes after what people have.
  const isGoal = ({ name }: BranchName) => Number(name.startsWith('goal/'));
  const others = all.filter(({ remote, name }) => remote !== null || name !== now).toSorted((a, b) => isGoal(a) - isGoal(b));
  const item = (branch: BranchName): MenuItem => ({ label: fullName(branch), fact: ago(branch.at), on: branch.ref === from?.ref, onPress: () => onPick(branch) });
  const nowName = now ?? t('frame.commitNow');
  return (
    <Menu
      find={t('frame.findBranch')} button={<Button kind="bare" icon={GitBranch} label={from ? fullName(from) : nowName} hint={t('frame.fromBranch')} opens />}
      items={[{ label: nowName, fact: t('frame.checkedOut'), on: from === null, onPress: () => onPick(null) }, ...others.slice(0, mostShown).map(item)]}
      look={async (text) => [
        ...others.slice(mostShown).filter((branch) => fullName(branch).toLowerCase().includes(text.toLowerCase())).slice(0, mostShown).map(item),
        ...(await pullsLike(projectId, text)).map(item),
      ]}
    />
  );
}

/** GitHub is asked for a number only, not at every letter of a branch's name. */
async function pullsLike(projectId: string, text: string): Promise<BranchName[]> {
  if (!/^#?\d+$|\/pull\/\d+/.test(text)) return [];
  const answer = await askCore<PullList>(wayTo({ projectId }, 'git/pulls', { search: text })).catch(() => null);
  return answer?.state === 'list' ? answer.pulls.map(({ number, title, at }) => ({ ref: `refs/pull/${number}/head`, name: `#${number} ${title}`, remote: null, at, folder: null })) : [];
}

/** How much checking the goals of the chat get that begins here. Where it is another than the project's, one press more makes it that of all new chats there. */
function LevelMenu({ projectId }: { projectId: string }) {
  const address = `/api/settings?project=${encodeURIComponent(projectId)}`;
  const { value } = useAnswer(SettingsSchema, address);
  const name = `new:${projectId}`;
  const chosen = useLevel(name);
  const chosenFlow = useWorkflow(name);
  const isGoal = useIsGoal(name);
  if (!value) return null;
  const { values: { level: its, workflow: itsFlow, workflows, caps } } = value;
  const isChanged = typeof chosenFlow === 'object';
  const flow = isChanged ? chosenFlow : chosenFlow ? workflows.find(({ id }) => id === chosenFlow) : chosen ? null : itsFlow;
  // As the core will have it: what a person sets as a goal has to be tested.
  const level = isGoal && (chosen ?? its) === 'plain' ? 'saver' : (chosen ?? its);
  const isOther = isChanged || (flow ? flow.id !== itsFlow?.id : level !== its || itsFlow !== null);
  // One that was deleted meanwhile: the core will refuse it, so no level is shown in its place.
  const isGone = chosenFlow !== undefined && !flow;
  const label = flow?.name ?? (isGone ? t('settings.flow.one') : t(`frame.levels.${level}`));
  // Nobody can begin with it before its models are chosen, and that is done in the settings.
  const isUnset = !workflows.some(({ planned }) => planned);
  const choose = (next: Level | `flow:${string}` | typeof settingUp) => next === settingUp ? go({ view: 'settings', page: `work:${settingUp}` }) : writeDraft(name, (one) => {
    const id = workflows.find((other) => `flow:${other.id}` === next)?.id;
    if (id) return { ...one, level: undefined, workflow: id === itsFlow?.id ? undefined : id };
    return { ...one, level: next === 'own' || (next === its && !itsFlow) ? undefined : (next as Exclude<Level, 'own'>), workflow: undefined };
  });
  async function keep(): Promise<void> {
    putAnswer(address, await ask(SettingsChangedSchema, '/api/settings', { method: 'POST', body: { project: projectId, set: flow ? { workflow: flow } : { level } } }));
    writeDraft(name, (one) => ({ ...one, level: undefined, workflow: undefined }));
  }
  return (
    <Pick
      name={t('goal.level', { level: label })} icon={Gauge} now={label} isQuiet={!flow && !isGone && level === 'plain'}
      head={t('frame.howChecked')}
      groups={[[...(its === 'own' && !itsFlow ? [...levels, its] : levels).map((one) => ({
        value: one as Parameters<typeof choose>[0], label: t(`frame.levels.${one}`), isOn: !flow && !isGone && one === level,
        hint: t(`settings.work.does.${one}`),
      })), ...(isUnset ? [{ value: settingUp, label: `${t('settings.flow.planned')}…`, isOn: false, hint: t('settings.flow.plannedDoes') }] : [])], workflows.map((one) => ({ value: `flow:${one.id}` as const, label: one.name, isOn: one.id === flow?.id, hint: facts(...(one.builders ? [t('settings.flow.plan'), t('settings.flow.build')] : []), ...one.steps.map(({ kind }) => t(`settings.flow.kind.${kind}`))) }))]}
      foot={(close) => <>
        {isOther && !isGone && (isChanged || !isLoose(projectId)) && <div className="for-new"><span>{t('box.ofThisChat')}</span>{!isChanged && <Button kind="bare" label={t('frame.levelForProject')} onPress={keep} />}</div>}
        {!isGone && <Button kind="bare" icon={SquarePen} label={`${t('settings.flow.forChat')}…`} onPress={() => { close(); layWorkflowOf(name); }} />}
        {caps.goal !== null && <p>{upperFirst(t('frame.levelStops', { share: share(caps.goal) }))}</p>}
      </>}
      onPick={choose}
    />
  );
}
