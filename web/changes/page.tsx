import { Archive, ArrowDown, ArrowUp, Check, Copy, FoldVertical, GitCompare, Search, Square, Undo2 } from 'lucide-react';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { Goal } from '../../protocol/goals.ts';
import type { Discarded, FileDiff, FolderChanges, KeptStep } from '../../protocol/git.ts';
import { copy } from '../chat/copy.tsx';
import { putBehind } from '../chat/draft.ts';
import { useDevice } from '../frame/device.ts';
import { useFeature } from '../frame/features.ts';
import { useKept } from '../frame/kept.ts';
import { Panel } from '../frame/panel-area.tsx';
import { go, usePlace } from '../frame/place.ts';
import { HomeBar } from '../goals/home-bar.tsx';
import { tell } from '../list/way-back.ts';
import { forBrowser } from '../live/key.ts';
import { useOverSsh } from '../live/machines.ts';
import { projectOfNew } from '../live/not-yet.ts';
import { useChat, useGoal, useLineState, useLists, useWorkplace } from '../live/use-store.ts';
import { askCore } from '../panels/ask-core.ts';
import { About, Head, Nothing, Open } from '../panels/head.tsx';
import { useOpened } from '../panels/opened.tsx';
import { Seek } from '../panels/seek.tsx';
import { Button } from '../parts/button.tsx';
import { Tick } from '../parts/checkbox.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { Loading } from '../parts/skeleton.tsx';
import { facts, moment, number, t } from '../words/words.ts';
import { useAnswer as useAgents } from '../live/answers.ts';
import { AgentsSchema } from '../../protocol/services.ts';
import { useAnswer } from './answer.ts';
import { BranchLine } from './branch-line.tsx';
import { useFolderChanges, useGitWay } from './changes-here.ts';
import { CommitBox } from './commit-box.tsx';
import { DiffList, FileCounts, isLong, sumOf, type OneFile } from './diff-list.tsx';
import { createDiffs } from './diffs.ts';
import { messageOf, setMessage, setRemarks, setSeen, useRemarks, useSeen, wordsOf, type Remark } from './remarks.ts';
import { useFileActs } from './file-acts.ts';
import { More, Views, type View } from './more.tsx';
import { Stopped } from './stopped.tsx';
import { halfDone, stopOf, type Stop } from './stuck.ts';
import { useIsWide } from './wide.ts';
import './page.css';

type Here = Extract<FolderChanges, { state: 'here' }>;
/** What is looked at: the work of the chat, all that is open in the folder, the whole branch against the one it was cut from or against `base`, or one goal. */
type Scope = { is: 'chat' | 'folder' } | { is: 'branch'; base?: string } | { is: 'goal'; id: string };

/** What changed: `path` is the file to go to. */
export function Changes({ chatId, path }: { chatId: string; path?: string }) {
  const chat = useWorkplace(chatId);
  const [kept, setView] = useKept<View | null>(`changes view ${chatId}`, null);
  const hasTurns = useFeature('by-turn');
  // It stays kept: with the shape that has it, it is open again.
  const view = kept?.is === 'turns' && !hasTurns ? null : kept;
  // Somebody asked for a file of the changes, from the talk.
  useEffect(() => {
    if (path) setView(null);
  }, [path, setView]);
  if (!chat) return null;
  return <Page key={chatId} chatId={chatId} projectId={chat.projectId} path={path} view={view} onView={setView} />;
}

const branchName = (ref: string | null) => ref?.replace(/^refs\/(?:heads|remotes)\//, '') ?? '';

function Page({ chatId, projectId, path, view, onView }: { chatId: string; projectId: string; path: string | undefined; view: View | null; onView: (view: View | null) => void }) {
  const of = useMemo(() => ({ projectId, chatId }), [projectId, chatId]);
  const wayOf = useGitWay(of);
  const isAway = useLineState().is === 'away';
  const place = usePlace();
  // Before the chat is there, nothing is its own.
  const isNew = projectOfNew(chatId) !== null;
  // Of one that is over the core tells no differences: those of the whole chat hold them.
  const goals = useLists().goals.filter((one) => one.leadChatId === chatId && one.state !== 'dropped' && one.state !== 'done');
  const [kept, setScope] = useKept<Scope>(`changes scope ${chatId}`, { is: isNew ? 'folder' : 'chat' });
  // A goal that is open in the talk has its files here.
  const goalAt = place.view === 'goal' && goals.some(({ id }) => id === place.goalId) ? place.goalId : null;
  // Over ssh alone the changes of the folder are read, and no more is done with them from here.
  const overSsh = useOverSsh(projectId);
  const scope: Scope = overSsh ? { is: 'folder' } : goalAt ? { is: 'goal', id: goalAt } : kept.is === 'goal' && !goals.some(({ id }) => id === kept.id) ? { is: 'chat' } : kept;
  const [hideSpace, setHideSpace] = useDevice('changes-hide-space', false);
  const [canPair, setCanPair] = useDevice('changes-two-columns', true);
  const [isWrapped, setWrapped] = useDevice('changes-wrap', true);
  const [isFinding, setFinding] = useState(false);
  const [text, setText] = useState('');
  const wanted = useDeferredValue(isFinding && text.trim().length > 1 ? text.trim() : '');

  // The branch to compare with is known only from an answer.
  const plain = useFolderChanges(of);
  const main = plain.changes?.state === 'here' ? plain.changes.defaultBase : null;
  const against = scope.is === 'branch' ? (scope.base ?? main) : null;
  const own = useFolderChanges(of, { hideSpace, text: wanted, ...(scope.is === 'chat' && { chat: chatId }), ...(against && { base: against }) });
  const goal = useGoalFiles(scope.is === 'goal' ? scope.id : null);
  const changes = own.changes ?? null;
  const here = changes?.state === 'here' ? changes : null;

  const [stop, setStop] = useState<Stop | null>(null);
  const [isCommitting, setCommitting] = useState(false);
  const [large, setLarge] = useState<string[] | null>(null);
  /** What was stopped by the files that are committed now. */
  const afterCommit = useRef<(() => void) | null>(null);
  const beginCommit = () => {
    if (scope.is === 'branch') setScope({ is: 'folder' });
    setCommitting(true);
  };
  const closeCommit = () => {
    afterCommit.current = null;
    setCommitting(false);
  };
  const listed: OneFile[] = scope.is === 'goal' ? goal.files : (here?.files ?? []);
  const folder = here?.top ?? '';
  const scopeKey = `${folder} ${scope.is === 'goal' ? scope.id : scope.is === 'branch' && scope.base ? `branch ${scope.base}` : scope.is}`;
  const words = wanted.toLowerCase();
  const files = useMemo(
    () => listed.filter((file) => (!hideSpace || !file.onlySpace) && (words === '' || file.path.toLowerCase().includes(words) || ('hit' in file && Boolean(file.hit)))),
    [listed, hideSpace, words],
  );

  const diffs = useMemo(() => {
    if (scope.is === 'goal') {
      return createDiffs({
        async diff(file) {
          const { hunks, left, binary } = await askCore<Pick<FileDiff, 'hunks' | 'left' | 'binary'>>(`/api/goals/${encodeURIComponent(scope.id)}/changes?path=${encodeURIComponent(file)}`);
          return { file: { path: file, from: null, how: 'edit', modes: { old: null, new: null }, added: 0, removed: 0, hunks, left, binary } };
        },
      });
    }
    const base = here?.base.branch ?? (scope.is === 'chat' ? here?.base.from : undefined);
    return createDiffs({
      async diff(file, from) {
        const { files: [found], end } = await askCore<{ files: FileDiff[]; end: number | null }>(wayOf('diff', { path: file, from: from ?? undefined, base: scope.is === 'folder' ? undefined : base, hideSpace: hideSpace ? 1 : undefined }));
        return { file: found ?? null, end };
      },
      lines: async (file, first, last) => (await askCore<{ lines: string[] }>(wayOf('lines', { path: file, first, last }))).lines,
    });
  }, [scope.is, scope.is === 'goal' ? scope.id : '', here?.base.from, here?.base.branch, hideSpace, wayOf]);

  // What was looked at is done with, and folds.
  const seen = useSeen(scopeKey);
  const [folds, setFolds] = useKept<Record<string, boolean>>(`changes folds ${chatId} ${scopeKey}`, {});
  const isFolded = useCallback((file: OneFile) => folds[file.path] ?? (seen[file.path] === file.mark || isLong(file)), [folds, seen]);
  const fold = (file: string, is: boolean) => setFolds({ ...folds, [file]: is });
  const mark = (file: OneFile) => {
    const isSeen = seen[file.path] === file.mark;
    setSeen(scopeKey, file.path, isSeen ? null : file.mark, listed);
    const { [file.path]: _, ...others } = folds;
    setFolds(others);
  };

  // Every listed file is chosen at first. One that came after the list was drawn has been seen by nobody.
  const [out, setOut] = useKept<string[]>(`changes left out ${folder}`, []);
  const open = useMemo(() => (scope.is === 'goal' || overSsh ? [] : (here?.files ?? []).filter((file) => file.open !== false && !file.conflict && file.type !== 'repository')), [here, scope.is, overSsh]);
  const known = useRef<Set<string> | null>(null);
  /** What an Undo here brings back is no stranger, also where the list is still the one from before it. */
  const returning = useRef(new Set<string>());
  useEffect(() => {
    if (!isCommitting) return void (known.current = null);
    // Asked anew, for instance without white space: until the answer is there no file has gone. Nor has one while a goal is looked at.
    if (!here || scope.is === 'goal') return;
    const before = known.current;
    known.current = new Set(open.map((file) => file.path));
    const late = before ? open.filter((file) => !before.has(file.path) && !returning.current.has(file.path) && !(file.from && before.has(file.from) && !out.includes(file.from))).map((file) => file.path) : [];
    for (const file of open) returning.current.delete(file.path);
    if (late.length > 0) setOut([...out, ...late]);
  }, [isCommitting, here, scope.is, open, out, setOut]);
  // Asked for from ⌘K, before the files were here.
  const [isAsked, setAsked] = useKept(`changes commit ${chatId}`, false);
  useEffect(() => {
    if (!isAsked || !here) return;
    setAsked(false);
    if (open.length > 0) beginCommit();
  }, [isAsked, here]);
  // Nobody commits or discards what is not on the screen.
  const shown = open.filter((file) => files.includes(file));
  const chosen = shown.filter((file) => !out.includes(file.path));

  const { value: agents } = useAgents(AgentsSchema, '/api/agents');
  const adapter = useChat(chatId)?.adapter;
  const canPropose = agents?.agents.some((agent) => agent.id === adapter && agent.canName) ?? false;
  const remarks = useRemarks(scopeKey);
  const change = useCallback((work: (now: Remark[]) => Remark[]) => setRemarks(scopeKey, work), [scopeKey]);
  const send = useCallback((some: Remark[]) => {
    putBehind(chatId, wordsOf(some, t('change.oldLine')));
    const gone = new Set(some.map(({ id }) => id));
    setRemarks(scopeKey, (now) => now.filter(({ id }) => !gone.has(id)));
    tell(() => t('change.sent', { count: some.length }), async () => setRemarks(scopeKey, (now) => [...now, ...some]));
  }, [chatId, scopeKey]);
  const written = remarks.filter((one) => one.text.trim());

  const [at, setAt] = useState<string | null>(null);
  const goTo = useRef<(path: string, remark?: string) => void>(() => {});
  const step = useRef<(by: 1 | -1) => void>(null);
  const visit = (file: OneFile, remark?: string) => {
    if (isFolded(file)) fold(file.path, false);
    requestAnimationFrame(() => goTo.current(file.path, remark));
  };
  // Asked for from the chat: a whole path, one from the project, or one as Git has it.
  const asked = useRef<string | null>(null);
  useEffect(() => {
    if (!path || asked.current === path || files.length === 0) return;
    const plainPath = path.replace(/:\d+(?::\d+)?$/, '').replace(`${folder}/`, '');
    const file = files.find((one) => one.path === plainPath || one.path === `${here?.within ?? ''}${plainPath}`);
    if (!file) return;
    asked.current = path;
    visit(file);
  });

  async function commit(message: string, agreed: string[] = []): Promise<void> {
    setStop(null);
    setLarge(null);
    try {
      const paths = chosen.map((file) => file.path);
      const { commit: id } = await askCore<{ commit: string }>(wayOf('commit'), { method: 'POST', body: { branch: here!.branch, message, files: paths, large: agreed } });
      setMessage(folder, '');
      setCommitting(false);
      setOut([]);
      const then = afterCommit.current;
      afterCommit.current = null;
      if (then) return void (await own.again(), then());
      tell(() => t('change.committed', { count: paths.length }), async () => {
        await askCore(wayOf('commit/take-back'), { method: 'POST', body: { commit: id } });
        returning.current = new Set(paths);
        setMessage(folder, message);
        await own.again();
      });
    } catch (error) {
      const next = stopOf(error);
      setStop(next);
      const stuck = (error as { more?: { stuck?: { kind: string; why?: string; files?: string[] } } }).more?.stuck;
      if (stuck?.why === 'large') setLarge(stuck.files ?? []);
    }
    await own.again();
  }
  function commitThese(some: string[], then: () => void): void {
    onView(null);
    setStop(null);
    setScope({ is: 'folder' });
    setOut(plain.changes?.state === 'here' ? plain.changes.files.map((file) => file.path).filter((file) => !some.includes(file)) : []);
    setCommitting(true);
    afterCommit.current = then;
  }
  /** What is asked before more goes than was pressed for: for good (`lost`), or lines of others too (`mixed`). */
  const [lost, setLost] = useState<{ files: { path: string; mark: string }[]; lost: string[]; mixed: string[]; asks: 'lost' | 'mixed' } | null>(null);
  async function discard(some: { path: string; mark: string }[], evenLost: string[] = [], evenMixed: string[] = []): Promise<void> {
    setStop(null);
    try {
      // What is shown as the work of the chat is all that goes.
      const answer = await askCore<Discarded>(wayOf('discard'), { method: 'POST', body: { files: some.map(({ path: file, mark: sign }) => ({ path: file, mark: sign })), evenLost, ...(scope.is === 'chat' && { chat: chatId, evenMixed }) } });
      if (answer.state === 'too-large') return setLost({ files: some, lost: answer.files, mixed: evenMixed, asks: 'lost' });
      if (answer.state === 'mixed') return setLost({ files: some, lost: evenLost, mixed: answer.files, asks: 'mixed' });
      if (answer.state === 'changed') setStop({ text: t('change.changedMeanwhile', { count: answer.files.length }), said: '', forAgent: false, why: 'other' });
      else tell(() => t('change.discarded', { count: some.length }), answer.step ? () => bringBack(answer.step!, some.map((file) => file.path)) : undefined);
    } catch (error) {
      setStop(stopOf(error));
    }
    await plain.again();
    await own.again();
  }
  async function bringBack(step: string, paths: string[] = []): Promise<void> {
    const { token } = await askCore<{ token: string }>(wayOf(`steps/${step}`));
    await askCore(wayOf(`steps/${step}/back`), { method: 'POST', body: { token } });
    returning.current = new Set(paths);
    await own.again();
  }
  const steps = useOpened(() => askCore<{ discarded: KeptStep[] }>(wayOf('steps')).then(({ discarded }) => discarded));
  // Offered whenever its branch is open again.
  const aside = useAnswer<{ aside: KeptStep[] }>(of, here && !overSsh ? wayOf('aside') : null).answer?.aside ?? [];
  const [passed, setPassed] = useKept<string[]>(`changes aside passed ${folder}`, []);
  const waiting = here ? aside.filter((one) => one.branch !== null && one.branch === here.branch && !passed.includes(one.id)) : [];

  /** That a file is seen. What goes with a commit is ticked in the list over them. */
  const tickOf = (file: OneFile) => !isCommitting && (
    <button type="button" role="checkbox" className="tick" aria-checked={seen[file.path] === file.mark} aria-label={t('change.markSeen', { name: file.path })} onClick={() => mark(file)}><Check /></button>
  );
  const actsOf = useFileActs(of, { top: folder, within: here?.within ?? '' });
  const menuOf = (file: OneFile): (MenuItem | 'line')[] => {
    return [
      // The files of a goal lie in a folder of its own.
      ...(scope.is === 'goal' ? actsOf({ path: file.path, how: 'delete' }) : actsOf(file)),
      { label: t(seen[file.path] === file.mark ? 'change.notSeen' : 'change.markSeen'), icon: Check, onPress: () => mark(file) },
      ...(open.some((one) => one.path === file.path) ? (['line', { label: t('change.discardOne'), icon: Undo2, danger: true, onPress: () => void discard([file]) }] satisfies (MenuItem | 'line')[]) : []),
    ];
  };
  const pictureOf = useCallback((file: OneFile, side: 'old' | 'new') => forBrowser(wayOf('picture', { path: file.path, from: file.from ?? undefined, side, v: file.mark, ...(scope.is !== 'folder' && { base: here?.base.branch ?? here?.base.from }) })), [wayOf, scope.is, here?.base.branch, here?.base.from]);

  const goalLine = useGoal(scope.is === 'goal' ? scope.id : '');
  const name = scope.is === 'goal' ? (goalLine?.title ?? '') : t(`change.scope.${scope.is}`, { branch: branchName(here?.base.branch ?? against) });
  const choose = (next: Scope) => {
    setScope(next);
    if (goalAt) go({ view: 'changes', chatId }, { replace: true });
  };
  const allFolded = files.length > 0 && files.every(isFolded);
  const ways: MenuItem[] = [
    { label: t('change.find'), icon: Search, onPress: () => setFinding(true) },
    { label: t(allFolded ? 'change.unfoldAll' : 'change.foldAll'), icon: FoldVertical, onPress: () => setFolds(Object.fromEntries(files.map((file) => [file.path, !allFolded]))) },
    ...(overSsh ? [] : [{ label: t('change.hideSpace'), on: hideSpace, onPress: () => setHideSpace(!hideSpace) }]),
    { label: t('change.twoColumns'), on: canPair, onPress: () => setCanPair(!canPair) },
    { label: t('file.wrap'), on: isWrapped, onPress: () => setWrapped(!isWrapped) },
  ];
  const scopes: (MenuItem | 'line')[] = overSsh ? ways : [
    ...([...(isNew ? [] : ['chat' as const]), 'folder', ...(main && branchName(main) !== here?.branch ? (['branch'] as const) : [])] as const).map((is): MenuItem => ({ label: t(`change.scope.${is}`, { branch: branchName(main) }), on: is === 'branch' ? scope.is === is && against === main : scope.is === is, onPress: () => choose({ is }) })),
    ...(against && against !== main ? [{ label: t('change.scope.branch', { branch: branchName(against) }), on: true, onPress: () => {} }] : []),
    ...(here ? [{ label: t('change.otherBranch'), icon: GitCompare, onPress: () => onView({ is: 'branches', toCompare: true }) }] : []),
    'line',
    ...goals.map((one): MenuItem => ({ label: one.title, on: scope.is === 'goal' && scope.id === one.id, onPress: () => choose({ is: 'goal', id: one.id }) })),
    'line',
    ...ways,
    'line',
    ...(here ? [
      { label: t('change.asideList'), icon: Archive, onPress: () => onView({ is: 'aside' }) },
      { label: t('change.discardedLately'), icon: Undo2, onPress: () => void steps.open() },
    ] : []),
  ];
  const [isWide, page] = useIsWide(900);
  const sum = sumOf(files);
  // Half a sum reads like a whole one.
  const isCounted = files.every((file) => file.added !== null || file.binary);
  const spaces = hideSpace ? listed.filter((file) => file.onlySpace).length : 0;
  /** What is not among the files below is said, however few they are. */
  const hasMore = spaces > 0 || (scope.is === 'chat' && Boolean(here?.others)) || Boolean(here && scope.is !== 'goal' && (here.rest.length > 0 || here.total > here.files.length + (here.others ?? 0)));

  if (changes?.state === 'no-repository' && scope.is !== 'goal') {
    if (overSsh) return <Panel tab="changes"><Nothing name={t('change.noRepository')} /></Panel>;
    return <Panel tab="changes"><Nothing name={t('change.noRepository')} act={<Button label={t('change.makeRepository')} onPress={() => askCore(wayOf('make'), { method: 'POST' }).then(own.again, (error) => setStop(stopOf(error)))} />}>{t('change.noRepositoryHint')}</Nothing></Panel>;
  }
  const uncommitted = plain.changes?.state === 'here' ? plain.changes.total : 0;
  const failed = scope.is === 'goal' ? goal.error : own.error;
  const isKnown = scope.is === 'goal' ? goal.isKnown : here !== null;
  const foot = overSsh ? <p className="over-ssh">{t('hands.changes', { machine: overSsh.name })}</p> : here && (view ? view.is !== 'pull' : scope.is !== 'goal') && <>{!view && <HomeBar chatId={chatId} stamp={here.files.map(({ mark: sign }) => sign).join()} />}<BranchLine chatId={chatId} canWrite={canPropose} changes={here} uncommitted={uncommitted} wayOf={wayOf} onPull={(number) => onView({ is: 'pull', number })} onStop={setStop} onCommit={commitThese} onDone={(said) => { if (said) tell(() => said); void plain.again(); void own.again(); }} /></>;
  const stopped = stop && <Stopped stop={stop} chatId={chatId} onClose={() => { setStop(null); setLarge(null); }}>{large && <Button label={t('change.commitLarge')} onPress={() => commit(messageOf(folder), large)} />}</Stopped>;
  if (view && !overSsh) {
    return (
      <Panel tab="changes" foot={foot}>
        <Views view={view} onView={onView} />
        {stopped && <div className="git-stopped">{stopped}</div>}
        <More view={view} of={of} wayOf={wayOf} onView={onView} onCompare={(base) => { choose({ is: 'branch', ...(base !== main && { base }) }); onView(null); }} />
      </Panel>
    );
  }
  return (
    <Panel tab="changes" foot={foot}>
      {!overSsh && <Views view={null} onView={onView} />}
      <div className="panel-page changes-page" ref={page}>
        <Head>
          <Menu button={<Open name={name} hint={t('change.whichChanges')} />} items={scopes} />
          <About>{isKnown && files.length > 0 && <><span>{t('file.count', { count: scope.is === 'goal' || words ? files.length : (here?.total && scope.is === 'folder' ? here.total : files.length) })}</span>{isCounted && <FileCounts {...(scope.is === 'folder' && !words && here?.lines ? here.lines : sum)} />}</>}</About>
          {files.length > 0 && <span className="change-steps"><Button icon={ArrowUp} hint={t('change.previous')} onPress={() => step.current?.(-1)} /><Button icon={ArrowDown} hint={t('change.next')} onPress={() => step.current?.(1)} /></span>}
          {scope.is !== 'goal' && here && open.length > 0 && !isCommitting && <Button label={t('change.commit')} off={isAway} onPress={beginCommit} />}
        </Head>
        {isFinding && <Seek name={t('change.findHint')} value={text} onChange={setText} onClose={() => { setFinding(false); setText(''); }}>{words && <span role="status">{t('change.matches', { count: files.length, all: listed.length })}</span>}</Seek>}
        {isCommitting && here && <CommitBox isAway={isAway} folder={folder} branch={here.branch} files={chosen.map((file) => `${file.path} ${file.mark}`).join('\n')} onPropose={canPropose ? (signal) => askCore<{ message: string }>(wayOf('sentence'), { method: 'POST', body: { chat: chatId, files: chosen.map((file) => file.path) }, signal }).then((answer) => answer.message) : undefined} chosen={chosen.length} hidden={open.length - shown.length} onCommit={commit} onClose={closeCommit} onDiscard={() => discard(chosen)} />}
        {stopped}
        {here?.busy && scope.is !== 'goal' && !overSsh && <Half here={plain.changes?.state === 'here' && plain.changes.busy ? plain.changes : here} wayOf={wayOf} chatId={chatId} onStop={setStop} onDone={() => { void plain.again(); void own.again(); }} />}
        {waiting.length > 0 && scope.is !== 'goal' && (
          <Notice level="info" onClose={() => setPassed([...passed, ...waiting.map(({ id }) => id)])}>
            {t('change.asideHere', { branch: here!.branch! })} <Button label={t('change.see')} onPress={() => onView({ is: 'aside' })} />
          </Notice>
        )}
        {steps.trouble}
        {steps.list && <Notice level="info" onClose={steps.close}>{steps.list.length === 0 ? t('change.nothingDiscarded') : <ul className="steps">{steps.list.map((one) => <li key={one.id}><span><bdi>{one.files.slice(0, 2).join(', ')}{one.files.length > 2 && ` +${one.files.length - 2}`}</bdi> <small>{moment(one.at)}</small></span><Button kind="bare" label={t('file.restore')} onPress={() => bringBack(one.id).then(steps.open, (error) => setStop(stopOf(error)))} /></li>)}</ul>}</Notice>}
        {failed && !isKnown && <Nothing name={t('change.cannotRead')} act={<Button label={t('state.tryAgain')} onPress={() => (scope.is === 'goal' ? goal.again() : void own.again())} />}>{stopOf(failed).text}</Nothing>}
        {!isKnown && !failed && <div className="git-reading"><Loading name={t('change.reading')} /></div>}
        {isKnown && files.length === 0 && (
          <Nothing name={t(words ? 'frame.nothingFound' : scope.is === 'goal' ? 'change.nothingByGoal' : scope.is === 'folder' || scope.is === 'branch' ? 'change.nothing' : here?.edited ? 'change.noneLeft' : 'change.nothingByChat')} act={scope.is === 'chat' && here?.others ? <Button label={t('change.seeOthers', { count: here.others })} onPress={() => choose({ is: 'folder' })} /> : undefined}>
            {spaces > 0 ? t('change.onlySpaces', { count: spaces }) : null}
          </Nothing>
        )}
        {files.length > 0 && (
          <>
            {/* One list is enough: this one stands there while files are chosen, and where they are too many to be found by scrolling. */}
            {isCommitting && shown.length > 1 && (
              <label className="choose-all">
                <Tick
                  checked={chosen.length === shown.length} some={chosen.length > 0 && chosen.length < shown.length}
                  onChange={({ target }) => { const its = shown.map((file) => file.path); setOut([...out.filter((one) => !its.includes(one)), ...(target.checked ? [] : its)]); }}
                />
                {t('change.chooseAll')}
              </label>
            )}
            {(isCommitting || files.length > 8 || hasMore) && <ul className="changed-files" aria-label={t('change.files')}>
              {(isCommitting || files.length > 8) && files.map((file) => {
                const isOpen = open.some((one) => one.path === file.path);
                const isIn = isOpen && !out.includes(file.path);
                const isSeen = seen[file.path] === file.mark;
                const cut = file.path.lastIndexOf('/') + 1;
                return (
                  <li key={file.path} data-at={file.path === at || undefined} data-seen={(!isCommitting && isSeen) || undefined}>
                    {isCommitting
                      ? <Tick checked={isIn} disabled={!isOpen} aria-label={t('change.choose', { name: file.path })} onChange={() => setOut(isIn ? [...out, file.path] : out.filter((one) => one !== file.path))} />
                      : <button type="button" role="checkbox" aria-checked={isSeen} aria-label={t('change.markSeen', { name: file.path })} onClick={() => mark(file)}>{isSeen ? <Check /> : <Square />}</button>}
                    <button type="button" className="to-file" title={file.path} onClick={() => visit(file)}><bdi>{file.path.slice(cut)}</bdi><small><bdi>{facts(file.path.slice(0, Math.max(0, cut - 1)), whoElse(file, chatId))}</bdi></small></button>
                    <FileCounts added={file.added} removed={file.removed} />
                  </li>
                );
              })}
              {here && scope.is !== 'goal' && here.total > here.files.length + (here.others ?? 0) && <li className="rest">{t('change.notAll', { shown: number(here.files.length), all: number(here.total) })}</li>}
              {here && scope.is !== 'goal' && here.rest.map((one) => <li key={one.folder} className="rest"><bdi>{one.folder}</bdi>, {t('change.newHere', { count: one.files })}</li>)}
              {spaces > 0 && <li className="rest">{t('change.onlySpaces', { count: spaces })}</li>}
              {scope.is === 'chat' && Boolean(here?.others) && <li className="rest"><button type="button" onClick={() => choose({ is: 'folder' })}>{t('change.others', { count: here!.others! })}</button></li>}
            </ul>}
            <DiffList
              files={files} diffs={diffs} isFolded={isFolded} onFold={fold} isPaired={canPair && isWide} isWrapped={isWrapped} remarks={remarks} onRemarks={change} onSend={send}
              menuOf={menuOf} tickOf={tickOf} pictureOf={pictureOf} onAt={setAt} goTo={goTo} step={step}
            />
          </>
        )}
        {/* One alone has its buttons at its line, unless its file is not in the list any more. */}
        {(written.length > 1 || written.some((one) => !files.some((file) => file.path === one.path))) && (
          <div className="all-remarks">
            <span>
              <Menu button={<Button kind="bare" label={t('change.remarks', { count: written.length })} opens />} items={[
                ...written.map((one): MenuItem => {
                  const file = files.find(({ path: its }) => its === one.path);
                  return { label: `${one.path.slice(one.path.lastIndexOf('/') + 1)}:${one.first}`, whole: one.path, about: one.text, off: !file && t('change.nothingLeft'), onPress: () => file && visit(file, one.id) };
                }),
                'line',
                { label: t('change.copyRemarks'), icon: Copy, onPress: () => void copy(wordsOf(written, t('change.oldLine'))) },
              ]} />
            </span>
            <Button label={t('change.sendAll')} onPress={() => send(written)} />
            <Button kind="bare" label={t('change.dropAll')} onPress={() => { change(() => []); tell(() => t('change.droppedAll', { count: written.length }), async () => change((now) => [...now, ...written])); }} />
          </div>
        )}
        <Dialog name={t(lost?.asks === 'mixed' ? 'change.mixedAsk' : 'change.lostAsk')} open={lost !== null} onClose={() => setLost(null)} answers={<><Button label={t('panel.no')} onPress={() => setLost(null)} /><Button label={t('change.discardAnyway')} onPress={() => { const what = lost!; setLost(null); return discard(what.files, what.lost, what.mixed); }} /></>}>
          <p>{lost?.asks === 'mixed' ? t('change.mixedWhy', { files: some(lost.mixed) }) : t('change.lostWhy', { files: some(lost?.lost ?? []) })}</p>
        </Dialog>
      </div>
    </Panel>
  );
}

/** The first of them by name, and how many more: whoever says yes to a loss has to know how much it is. */
const some = (files: string[]) => files.slice(0, 5).join(', ') + (files.length > 5 ? ` ${t('goal.ignored.more', { count: files.length - 5 })}` : '');

/** Said only where it is not simply the chat itself. */
function whoElse(file: OneFile & { by?: { chatId: string; helper?: string }[]; open?: boolean }, chatId: string): string | null {
  const helper = file.by?.find((one) => one.chatId === chatId && one.helper)?.helper;
  const others = file.by?.some((one) => one.chatId !== chatId);
  return facts(helper, others && t('change.alsoOthers'), file.open === false && t('change.isCommitted')) || null;
}

/** A merge or the like that was not finished: on, or back, or for the chat to solve. `here` is all of the folder: who changed a file in conflict does not matter. */
function Half({ here, wayOf, chatId, onStop, onDone }: { here: Here; wayOf: ReturnType<typeof useGitWay>; chatId: string; onStop: (stop: Stop) => void; onDone: () => void }) {
  const [isAsked, setAsked] = useState(false);
  const files = here.files.filter((file) => file.conflict).map((file) => file.path);
  const half = halfDone(here.busy!);
  const act = (what: string, body: unknown) => askCore(wayOf(what), { method: 'POST', body }).then(onDone, (error) => onStop(stopOf(error)));
  return (
    <Notice level="trouble">
      <p>{files.length > 0 ? t('change.halfConflict', { half, files: files.slice(0, 5).join(', '), count: files.length }) : half}</p>
      <div className="acts">
        <Button label={t('change.goOn')} onPress={() => act('go-on', { solved: files })} />
        {files.length > 0 && <Button label={t('change.letFix')} onPress={() => putBehind(chatId, t('change.solve', { half, files: files.join(', ') }))} />}
        <Button kind="bare" label={t('change.giveUp')} onPress={() => setAsked(true)} />
      </div>
      <Dialog name={t('change.giveUpAsk')} open={isAsked} onClose={() => setAsked(false)} answers={<><Button label={t('panel.no')} onPress={() => setAsked(false)} /><Button label={t('change.giveUp')} onPress={() => { setAsked(false); return act('give-up', {}); }} /></>}>
        <p>{t('change.giveUpWhy')}</p>
      </Dialog>
    </Notice>
  );
}

function useGoalFiles(goalId: string | null): { files: OneFile[]; isKnown: boolean; error: Error | null; again: () => void } {
  const changedAt = useGoal(goalId ?? '')?.changedAt;
  const [answer, setAnswer] = useState<{ of: string; goal: Goal | null; error: Error | null }>();
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (goalId === null) return;
    const over = new AbortController();
    askCore<Goal>(`/api/goals/${encodeURIComponent(goalId)}`, { signal: over.signal }).then(
      (goal) => setAnswer({ of: goalId, goal, error: null }),
      (error: Error) => void (over.signal.aborted || setAnswer({ of: goalId, goal: null, error })),
    );
    return () => over.abort();
  }, [goalId, changedAt, turn]);
  const goal = answer?.of === goalId ? answer.goal : null;
  const files = useMemo(() => (goal?.files ?? []).map((file): OneFile => ({ ...file, from: null, how: 'edit', binary: false, conflict: false, mark: `${file.added} ${file.removed} ${goal!.changedAt}` })), [goal]);
  return { files, isKnown: goal !== null, error: answer?.of === goalId ? answer.error : null, again: () => setTurn(turn + 1) };
}
