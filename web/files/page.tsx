import { BookOpen, Copy, Download, FileCode, FilePlus, FolderPlus, FolderTree, MessageSquarePlus, Pencil, Search, Trash2, Undo2, Upload, WrapText, X } from 'lucide-react';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { FileDiff, FolderChanges } from '../../protocol/git.ts';
import { useFolderChanges, useGitWay } from '../changes/changes-here.ts';
import { copy } from '../chat/copy.tsx';
import { putBehind } from '../chat/draft.ts';
import { useDevice } from '../frame/device.ts';
import { useKept } from '../frame/kept.ts';
import { isOnComputer } from '../frame/open-file.ts';
import { useOpenIn } from '../frame/open-in.ts';
import { Panel } from '../frame/panel-area.tsx';
import { go, isTalk, placeNow } from '../frame/place.ts';
import { tell } from '../list/way-back.ts';
import { useGuest } from '../live/guest.ts';
import { here } from '../live/here.ts';
import { forBrowser } from '../live/key.ts';
import { useLook, type FilesOf } from '../live/looks.ts';
import { useOverSsh } from '../live/machines.ts';
import { projectOfNew } from '../live/not-yet.ts';
import { useWorkplace } from '../live/use-store.ts';
import { askCore, wayTo } from '../panels/ask-core.ts';
import { About, Head, Nothing, Open } from '../panels/head.tsx';
import { quoteOf } from '../panels/into-chat.ts';
import { useOpened } from '../panels/opened.tsx';
import { OverText } from '../panels/over-text.tsx';
import { Breadcrumb, crumbsOf } from '../parts/breadcrumb.tsx';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { share, t } from '../words/words.ts';
import { allSafe, byItselfKey, deskOf, folderOf, hasPage, nameOf, saveAll, savesByItself, type FilesDesk, type Where } from './desk.ts';
import { editorLook, markChanged } from './editor-look.ts';
import { bytesOf, FileView } from './file-view.tsx';
import { Finder } from './finder.tsx';
import { Folders, type GitState, type Naming } from './folders.tsx';
import { seen } from './tree.ts';
import { comingIn, upload, type Coming, type Uploads } from './uploads.ts';
import { WriterLine } from './writer.tsx';
import './page.css';

/** The files of the folder this chat works in. `path` may name a line: `src/a.ts:12`. */
export function Files({ chatId, path }: { chatId: string; path: string | undefined }) {
  const chat = useWorkplace(chatId);
  if (!chat) return null;
  return <Panel tab="files"><Page key={`${chat.projectId} ${chat.folder}`} projectId={chat.projectId} chatId={chatId} folder={chat.folder} path={path} /></Panel>;
}

// Unsaved words are saved when the page goes; the browser asks only when that is not sure to work.
addEventListener('beforeunload', (event) => {
  if (allSafe()) return;
  saveAll();
  event.preventDefault();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && savesByItself()) saveAll();
});

/** Who hears that something was selected in an editor, or the cursor went elsewhere: what is on the page. The editors live longer than it. */
const hearers = new Set<() => void>();
const parts = { look: () => editorLook(() => hearers.forEach((hear) => hear())), isGone: (chatId: string) => projectOfNew(chatId) === null && !here().store.chat(chatId) && here().store.isAbsent(chatId) };
const hearSelected = (hear: () => void) => {
  hearers.add(hear);
  return () => void hearers.delete(hear);
};

function Page({ projectId, chatId, folder, path }: { projectId: string; chatId: string; folder: string; path: string | undefined }) {
  const of = useMemo(() => ({ projectId, chatId }), [projectId, chatId]);
  const desk = deskOf(of, folder, parts);
  const { tree, tabs, shown } = useSyncExternalStore(desk.subscribe, desk.now);
  const tab = tabs.find((one) => one.path === shown);
  const [isFinding, setFinding] = useKept(`files finding ${chatId}`, false);
  const [isTreeSeen, setTreeSeen] = useDevice('files-tree', true);
  const [naming, setNaming] = useState<Naming | null>(null);
  const [asked, setAsked] = useState<{ path: string; files: string } | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [byItself, setByItself] = useDevice(byItselfKey.replace('cindertrack.', ''), true);
  const [seesWriter, setSeesWriter] = useDevice('files-writer', false);
  const { changes } = useFolderChanges(of);
  const git = useMemo(() => statesOf(changes), [changes]);

  useLook(of, useMemo(() => [...seen(tree), ...tabs.map((one) => one.path)], [tree, tabs]), desk.changed);
  useEffect(() => {
    // No link led here: the chat was come back to, and it knows better which file was looked at last.
    if (path === undefined || (isTalk(placeNow()) && desk.now().shown !== null)) return;
    const over = new AbortController();
    askCore<{ path: string; kind: string; line: number | null; column: number | null }>(wayTo(of, 'files/point', { text: path }), { signal: over.signal }).then(
      ({ path: found, kind, line, column }) => {
        if (kind !== 'folder') desk.openFile(found, { line, column, keep: true });
        else desk.setTree({ ...desk.now().tree, open: new Set([...desk.now().tree.open, ...waysTo(found)]), at: found });
        setTrouble(null);
      },
      (error: Error) => void (over.signal.aborted || setTrouble(error.message)),
    );
    return () => over.abort();
  }, [desk, of, path]);
  useChangedLines(desk, of, tab?.opened ? shown : null, changes);

  const trying = (work: Promise<unknown>) => work.then(() => setTrouble(null), (error: Error) => setTrouble(error.message));
  const remove = (what: string) =>
    trying(desk.remove(what).then((back) => {
      const name = nameOf(what);
      tell(() => t(back ? 'file.deleted' : 'file.inBin', { name }), back ?? undefined);
    }));
  async function askRemove(what: string, isFolder: boolean): Promise<void> {
    if (!isFolder) return remove(what);
    const { files } = await askCore<{ files: { count: number; more: boolean } | null }>(wayTo(of, 'files/details', { path: what }));
    if (!files?.count) return remove(what);
    setAsked({ path: what, files: `${files.more ? '> ' : ''}${t('file.count', { count: files.count })}` });
  }
  const named = (name: string | null) => {
    const what = naming;
    setNaming(null);
    if (!name || !what) return;
    void trying(what.is === 'move' ? desk.move(what.path, name) : what.is === 'file' ? desk.newFile(what.folder, name) : desk.newFolder(what.folder, name));
  };
  const begin = (is: 'file' | 'folder', where: string) => {
    setTreeSeen(true);
    setNaming({ is, folder: where });
  };
  const uploads = useUploads(desk);
  const chooser = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState('');
  const pick = (where: string) => {
    setTarget(where);
    chooser.current!.click();
  };

  // Elsewhere the window would open where nobody sits.
  const canShow = useGuest() === null && isOnComputer(of.projectId);
  const openIn = useOpenIn(of);
  const overSsh = useOverSsh(of.projectId);
  const menuOf = (what: string, isFolder: boolean): (MenuItem | 'line')[] => {
    const where = isFolder ? what : folderOf(what);
    const words: MenuItem[] = [
      { label: t('file.mention'), icon: MessageSquarePlus, onPress: () => putBehind(chatId, `\`${what}${isFolder ? '/' : ''}\``) },
      { label: t('file.copyPath'), onPress: () => void copy(what) },
      { label: t('file.copyWholePath'), onPress: () => void copy(`${folder}/${what}`) },
    ];
    if (overSsh) {
      return [
        { label: t('file.newFile'), icon: FilePlus, onPress: () => begin('file', where) },
        ...(what === '' ? [] : [...(isFolder ? [] : [{ label: t('file.download'), icon: Download, onPress: () => location.assign(bytesOf(of, what, { download: 1 })) }]), 'line' as const, ...words]),
      ];
    }
    return [
      { label: t('file.newFile'), icon: FilePlus, onPress: () => begin('file', where) },
      { label: t('file.newFolder'), icon: FolderPlus, onPress: () => begin('folder', where) },
      { label: t('file.upload'), icon: Upload, onPress: () => pick(where) },
      'line',
      ...(what === '' ? [] : ([
        { label: t('file.move'), icon: Pencil, onPress: () => { setTreeSeen(true); setNaming({ is: 'move', path: what }); } },
        { label: t('file.duplicate'), icon: Copy, onPress: () => void trying(desk.copy(what)) },
        { label: t('file.download'), icon: Download, onPress: () => location.assign(isFolder ? forBrowser(wayTo(of, 'files/archive', { path: what })) : bytesOf(of, what, { download: 1 })) },
        'line',
        ...words,
        ...openIn(what),
        ...(canShow ? [{ label: t('file.showThere'), onPress: () => void trying(askCore(wayTo(of, 'files/open-in'), { method: 'POST', body: { path: what, show: true } })) }] : []),
        'line',
        { label: t('file.delete'), icon: Trash2, danger: true, onPress: () => void trying(askRemove(what, isFolder)) },
      ] satisfies (MenuItem | 'line')[])),
    ];
  };
  const bin = useBin(desk, of);
  const fileMenu: (MenuItem | 'line')[] = [
    ...tabs.map((one): MenuItem => ({ label: nameOf(one.path), fact: stateOf(one) ?? folderOf(one.path), on: one.path === shown, onPress: () => desk.select(one.path) })),
    'line',
    ...(tab
      ? ([
          { label: t('file.closeOne', { name: nameOf(tab.path) }), icon: X, onPress: () => void desk.close(tab.path) },
          ...(tab.opened?.kind === 'text' ? [{ label: t('file.wrap'), icon: WrapText, onPress: () => toggleWrap(desk, tab.path) }] : []),
        ] satisfies MenuItem[])
      : []),
    { label: t('file.byItself'), on: byItself, onPress: () => setByItself(!byItself) },
    ...(overSsh ? [] : [{ label: t('file.writer.show'), on: seesWriter, onPress: () => setSeesWriter(!seesWriter) }]),
    { label: t('file.foldAll'), onPress: desk.foldAll },
    ...(overSsh ? [] : [{ label: t('file.deletedLately'), icon: Undo2, onPress: () => void bin.open() }]),
    'line',
    ...menuOf(tab?.path ?? '', false),
  ];
  const openFound = (found: string, isFolder: boolean, where?: Where) => {
    setFinding(false);
    if (isFolder) desk.setTree({ ...desk.now().tree, open: new Set([...desk.now().tree.open, ...waysTo(found)]), at: found });
    else desk.openFile(found, { ...where, keep: true });
  };
  const isUnsaved = tab && tab.save.is !== 'saved';
  return (
    <div className="panel-page files-page">
      <Head>
        <Menu button={<Open name={tab ? nameOf(tab.path) : t('frame.files')} hint={t('file.openFiles')} />} items={fileMenu} />
        <About>{tab && <span className="file-way">{folderOf(tab.path) && <Breadcrumb most={3} steps={crumbsOf(folderOf(tab.path), (path) => { setTreeSeen(true); openFound(path, true); })} />}<bdi>{stateOf(tab)}</bdi></span>}</About>
        {tab && hasPage(tab) && <Button icon={tab.view === 'page' ? FileCode : BookOpen} hint={t(tab.view === 'page' ? 'file.seeSource' : 'file.seePage')} onPress={() => desk.show(tab.path, tab.view === 'page' ? 'source' : 'page')} />}
        {tab && <Button icon={FolderTree} hint={t('file.folders')} on={isTreeSeen} onPress={() => setTreeSeen(!isTreeSeen)} />}
        <Button icon={Search} hint={t('file.findName')} on={isFinding} onPress={() => setFinding(!isFinding)} />
        {isUnsaved && <Button label={t('file.save')} busy={tab.save.is === 'saving' && t('file.saving')} onPress={() => desk.save(tab.path).then(() => {})} />}
      </Head>
      {trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{trouble}</Notice>}
      <UploadLine {...uploads} />
      {bin.trouble}
      {bin.list && (
        <Notice level="info" onClose={bin.close}>
          {bin.list.length === 0 ? t('file.binEmpty') : <ul className="bin">{bin.list.map((one) => <li key={one.id}><bdi>{one.path}</bdi><Button kind="bare" label={t('file.restore')} onPress={() => trying(bin.restore(one.id))} /></li>)}</ul>}
        </Notice>
      )}
      {isFinding ? <Finder of={of} onOpen={openFound} onClose={() => setFinding(false)} /> : (
        <div className="files-body">
          {(isTreeSeen || !tab) && <Folders desk={desk} tree={tree} shown={shown} git={git} naming={naming} onNamed={named} menuOf={menuOf} onDrop={(where, data) => (overSsh ? setTrouble(t('hands.notYet', { machine: overSsh.name })) : void comingIn(where, data).then(uploads.begin))} />}
          {tab ? <div className="file-open"><FileView desk={desk} tab={tab} /></div> : tree.folders.get('')?.count === 0 && <Nothing name={t('file.noFiles')} act={<Button icon={FilePlus} label={t('file.newFile')} onPress={() => begin('file', '')} />} />}
        </div>
      )}
      {tab && !isFinding && seesWriter && !overSsh && desk.editorOf(tab.path) && !(tab.view === 'page' && hasPage(tab)) && !(tab.opened?.kind === 'text' && (tab.opened.part || tab.opened.outside)) && <WriterLine desk={desk} of={of} tab={tab} onMove={hearSelected} />}
      {tab && !isFinding && <Selected desk={desk} path={tab.path} chatId={chatId} />}
      <input ref={chooser} type="file" multiple hidden onChange={({ currentTarget }) => {
        uploads.begin([...currentTarget.files!].map((file) => ({ path: target ? `${target}/${file.name}` : file.name, file })));
        currentTarget.value = '';
      }} />
      <Dialog name={t('file.deleteAsk', { name: asked ? nameOf(asked.path) : '' })} open={asked !== null} onClose={() => setAsked(null)}
        answers={<><Button label={t('panel.no')} onPress={() => setAsked(null)} /><Button label={t('file.delete')} onPress={() => { const what = asked!.path; setAsked(null); void remove(what); }} /></>}>
        {asked && <p>{t('file.deleteWhy', { files: asked.files })}</p>}
      </Dialog>
    </div>
  );
}

/** The folder itself and all on the way to it. */
const waysTo = (path: string): string[] => path.split('/').map((_, index, all) => all.slice(0, index + 1).join('/')).filter(Boolean);

function stateOf({ save, isGone, changedAt, error, opened }: { save: { is: string }; isGone: boolean; changedAt: number | null; error: string | null; opened: unknown }): string | undefined {
  if (error && !opened) return t('file.failed');
  if (isGone) return t('file.isGone');
  if (save.is !== 'saved') return t('file.unsaved');
  return changedAt ? t('file.changedJustNow') : undefined;
}

const wrapped = new WeakMap<object, boolean>();
function toggleWrap(desk: FilesDesk, path: string): void {
  const editor = desk.editorOf(path);
  if (!editor) return;
  const next = !(wrapped.get(editor) ?? editor.view.lineWrapping);
  wrapped.set(editor, next);
  editor.setWrap(next);
}

/** Files Git calls new or edited, by their way in the project. */
function statesOf(changes: FolderChanges | null): Map<string, GitState> {
  const states = new Map<string, GitState>();
  if (changes?.state !== 'here') return states;
  for (const { path, how } of changes.files) if (path.startsWith(changes.within)) states.set(path.slice(changes.within.length), how === 'new' ? 'new' : 'edit');
  return states;
}

/** Marks the lines of the open file that are not in the last commit. */
function useChangedLines(desk: FilesDesk, of: Required<FilesOf>, path: string | null, changes: FolderChanges | null): void {
  const wayOf = useGitWay(of);
  const within = changes?.state === 'here' ? changes.within : null;
  const mark = changes?.state === 'here' && path !== null ? changes.files.find((one) => one.path === changes.within + path)?.mark : undefined;
  useEffect(() => {
    if (path === null || within === null) return;
    const editor = desk.editorOf(path);
    if (!editor) return;
    if (mark === undefined) return markChanged(editor.view, []);
    const over = new AbortController();
    askCore<{ files: FileDiff[] }>(wayOf('diff', { path: within + path }), { signal: over.signal }).then(({ files }) => {
      const lines = files.flatMap(({ hunks }) => hunks.flatMap((hunk) => {
        let at = hunk.new;
        return hunk.lines.flatMap((line) => (line[0] === '+' ? [at++] : line[0] === ' ' ? (at++, []) : []));
      }));
      // A new file is new as a whole, and a mark beside every line says nothing.
      if (desk.editorOf(path) === editor) markChanged(editor.view, files[0]?.how === 'new' ? [] : lines);
    }, () => {});
    return () => over.abort();
  }, [desk, path, within, mark, wayOf]);
}

/** Under what is selected in the text: into the chat, or into the clipboard. */
function Selected({ desk, path, chatId }: { desk: FilesDesk; path: string; chatId: string }) {
  const [at, setAt] = useState<{ x: number; y: number; many: boolean } | null>(null);
  const isDown = useRef(false);
  const look = useEffectEvent(() => {
    const editor = desk.editorOf(path);
    const { main } = editor?.view.state.selection ?? {};
    if (!editor || !main || main.empty || isDown.current || !editor.dom.isConnected) return setAt(null);
    // Measured after the editor has drawn.
    requestAnimationFrame(() => {
      if (!editor.dom.isConnected) return setAt(null);
      const place = editor.dom.getBoundingClientRect();
      const end = editor.view.coordsAtPos(main.to, -1);
      const lines = editor.selected();
      setAt(end && lines && end.bottom > place.top && end.top < place.bottom ? { x: Math.max(place.left + 60, Math.min(end.left, place.right)), y: end.bottom, many: lines.to > lines.from } : null);
    });
  });
  useEffect(() => {
    const off = hearSelected(look);
    const over = new AbortController();
    const { signal } = over;
    addEventListener('pointerdown', ({ target }) => void (isDown.current = Boolean((target as Element).closest?.('.editor-place'))), { capture: true, signal });
    for (const name of ['pointerup', 'pointercancel']) addEventListener(name, () => {
      if (!isDown.current) return;
      isDown.current = false;
      requestAnimationFrame(look);
    }, { signal });
    return () => {
      off();
      over.abort();
    };
  }, []);
  useEffect(look, [path]);
  if (!at) return null;
  const editor = desk.editorOf(path)!;
  return (
    <OverText x={at.x} y={at.y} name={t('shell.selected')}>
      <Button kind="bare" label={t(at.many ? 'file.askLines' : 'file.askLine')} onPress={() => {
        const lines = editor.selected();
        if (!lines) return;
        void desk.save(path);
        putBehind(chatId, quoteOf(path, lines));
        editor.view.dispatch({ selection: { anchor: editor.view.state.selection.main.to } });
        setAt(null);
      }} />
      <Button kind="bare" label={t('frame.copy')} onPress={() => void copy(editor.view.state.sliceDoc(editor.view.state.selection.main.from, editor.view.state.selection.main.to)).then(() => setAt(null))} />
    </OverText>
  );
}

function useUploads(desk: FilesDesk) {
  const [now, setNow] = useState<Uploads | null>(null);
  const stop = useRef<() => void>(() => {});
  const begin = useCallback((files: Coming[], exists: 'refuse' | 'replace' | 'both' = 'refuse') => {
    if (files.length === 0) return;
    stop.current = upload(desk.of, files, exists, (told) => {
      setNow(!told.isRunning && told.there.length === 0 && told.failed.length === 0 ? null : told);
      if (!told.isRunning) desk.renewFolders();
    });
  }, [desk]);
  return { now, begin, stop: () => stop.current(), forget: () => setNow(null) };
}

function UploadLine({ now, begin, stop, forget }: ReturnType<typeof useUploads>) {
  if (!now) return null;
  if (now.isRunning) return <div className="upload-line" role="status"><span>{t('file.uploading', { done: now.done, count: now.count, share: share(now.share) })}</span><Button kind="bare" label={t('chat.stop')} onPress={stop} /></div>;
  return (
    <Notice level="trouble" onClose={forget}>
      {now.failed.map((one) => <p key={one.path}><bdi>{one.path}</bdi>: {one.text}</p>)}
      {now.there.length > 0 && (
        <>
          <p>{t('file.isThere', { count: now.there.length, name: nameOf(now.there[0]!.path) })}</p>
          <div className="acts">
            <Button label={t('file.keepBoth')} onPress={() => begin(now.there, 'both')} />
            <Button label={t('file.replaceThem')} onPress={() => begin(now.there, 'replace')} />
            <Button kind="bare" label={t('file.skip')} onPress={forget} />
          </div>
        </>
      )}
    </Notice>
  );
}

/** What was deleted here lately and is still kept. */
function useBin(desk: FilesDesk, of: FilesOf) {
  const bin = useOpened(() => askCore<{ id: string; path: string }[]>(wayTo(of, 'files/bin')));
  return {
    ...bin,
    async restore(id: string): Promise<void> {
      await askCore(wayTo(of, 'files/restore'), { method: 'POST', body: { id, exists: 'both' } });
      desk.renewFolders();
      await bin.open();
    },
  };
}
