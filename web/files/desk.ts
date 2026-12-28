import type { Extension } from '@codemirror/state';
import type { Folder, Opened, Spot, Version } from '../../protocol/files.ts';
import { wornNow } from '../frame/look.ts';
import { isNameOfNext, nameBefore } from '../frame/open-tabs.ts';
import type { FilesOf } from '../live/looks.ts';
import { projectOfNew } from '../live/not-yet.ts';
import { askCore, Declined, wayTo } from '../panels/ask-core.ts';
import { t } from '../words/words.ts';
import { createEditor, type Editor } from './editor.ts';
import { createSaver, type Saver, type SaveState } from './save.ts';
import { closeAll, failed, newTree, open as openFolder, put, reading, refresh, reveal, toRead, type Tree } from './tree.ts';

/** One open file. What stands in its editor is not in here. */
export interface Tab {
  path: string;
  /** Opened for a look: the next one takes its place. An edit or a second press keeps it. */
  isLook: boolean;
  /** Null: still being read, or it could not be. */
  opened: Opened | null;
  error: string | null;
  save: SaveState;
  /** Not on the disk any more. The text is still here. */
  isGone: boolean;
  /** Who changed the disk since it was opened, for a word about it. */
  changedAt: number | null;
  /** Drawn as a page, or its source. */
  view: 'page' | 'source';
}
export interface Desk {
  tree: Tree;
  tabs: Tab[];
  /** The path of the one that is shown. */
  shown: string | null;
}
interface Work {
  editor: Editor;
  saver: Saver | null;
  /** The version on the disk that the person was told of, or has looked at beside their own. */
  seen?: string | undefined;
}
export interface Where {
  line?: number | null;
  column?: number | null;
  /** For good, not just for a look. */
  keep?: boolean;
}

const listedAtOnce = 2000;
const mostAsked = 5000;
export const byItselfKey = 'cindertrack.saves-by-itself';
export const savesByItself = (): boolean => localStorage.getItem(byItselfKey) !== 'false';

export const nameOf = (path: string): string => path.split('/').at(-1) || path;
export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));
export const isMarkdown = (path: string): boolean => /\.(?:md|markdown|mdx)$/i.test(path);
/** What has a page besides its source. */
export const isSheet = (path: string): boolean => /\.(?:csv|tsv)$/i.test(path);
export const isNotebook = (path: string): boolean => /\.ipynb$/i.test(path);
export const hasPage = ({ path, opened }: Tab): boolean =>
  (opened?.kind === 'text' && (isSheet(path) || isNotebook(path))) ||
  (opened?.kind === 'text' && opened.part === null && isMarkdown(path)) || (opened !== null && 'source' in opened && opened.source !== null);

export type FilesDesk = ReturnType<typeof createDesk>;

/** The files of one folder a person works in: what is open of its tree, the open files, and what is not saved yet. Lives as long as the page of the browser. */
export function createDesk(of: FilesOf, parts: { look(path: string): Extension }) {
  const listeners = new Set<() => void>();
  const works = new Map<string, Work>();
  /** The last reading of each file: an earlier answer never lands in its place. */
  const turns = new Map<string, number>();
  let desk: Desk = { tree: newTree(), tabs: [], shown: null };

  function become(next: Partial<Desk>): void {
    desk = { ...desk, ...next };
    for (const listener of listeners) listener();
    readFolders();
  }
  const tabOf = (path: string) => desk.tabs.find((tab) => tab.path === path);
  const change = (path: string, part: Partial<Tab>) => become({ tabs: desk.tabs.map((tab) => (tab.path === path ? { ...tab, ...part } : tab)) });

  function readFolders(): void {
    const paths = toRead(desk.tree);
    if (paths.length === 0 || listeners.size === 0) return;
    desk = { ...desk, tree: paths.reduce(reading, desk.tree) };
    for (const path of paths) void readFolder(path);
  }
  async function readFolder(path: string, from = 0, most = listedAtOnce): Promise<void> {
    try {
      const { count, entries } = await askCore<Folder>(wayTo(of, 'files/folder', { path, from, most: Math.min(most, mostAsked) }));
      become({ tree: put(desk.tree, path, { count, entries }, from) });
    } catch (error) {
      become({ tree: failed(desk.tree, path, (error as Error).message) });
    }
  }
  function readAgain(paths: string[]): void {
    for (const path of paths) {
      const known = desk.tree.folders.get(path);
      if (known?.entries) void readFolder(path, 0, Math.max(listedAtOnce, known.entries.length));
      else if (known) become({ tree: openFolder(desk.tree, path) });
    }
  }

  function work(path: string, text: string, version: Version | null, opened: Extract<Opened, { kind: 'text' }> | null): void {
    const mayWrite = opened ? opened.mayWrite : true;
    const editor = createEditor({
      path, text, readOnly: !mayWrite, wrap: wornNow().code.wrap || isMarkdown(path) || matchMedia('(width < 760px)').matches, firstLine: opened?.part?.line, look: parts.look(path),
      changed() {
        saver?.typed();
        const tab = tabOf(path);
        if (tab?.isLook || tab?.changedAt) change(path, { isLook: false, changedAt: null });
      },
    });
    const saver = version && mayWrite ? saverOf(path, version.hash, () => editor.text()) : null;
    works.get(path)?.editor.end();
    works.set(path, { editor, saver });
  }
  function saverOf(path: string, hash: string, read: () => string): Saver {
    return createSaver({
      hash, read,
      async send(text, over) {
        const { version } = await askCore<{ version: Version }>(wayTo(of, 'files/save'), { method: 'POST', body: { path, text, encoding: encodingOf(path), hash: over } }).catch((error) => {
          if (error instanceof Declined && error.code === 'changed') {
            const its = works.get(path);
            if (its) its.seen = error.more.version?.hash;
            change(path, { isGone: false });
          }
          throw error;
        });
        change(path, { isGone: false });
        return version;
      },
      byItself: savesByItself,
      tell: (save) => change(path, { save }),
    });
  }
  function encodingOf(path: string): string {
    const opened = tabOf(path)?.opened;
    return opened?.kind === 'text' ? opened.encoding : opened && 'source' in opened && opened.source ? opened.source.encoding : 'utf-8';
  }

  async function read(path: string, { line, column }: Where = {}, spot?: Partial<Spot>): Promise<void> {
    const turn = (turns.get(path) ?? 0) + 1;
    turns.set(path, turn);
    try {
      const opened = await askCore<Opened>(wayTo(of, 'files/open', { path, line: spot?.line ?? line ?? undefined, at: spot?.at }));
      if (turns.get(path) !== turn || !tabOf(path)) return;
      if (opened.kind === 'text') work(path, opened.text, opened.version, opened);
      else if ('source' in opened && opened.source) work(path, opened.source.text, opened.source.version, { ...opened, ...opened.source, kind: 'text', part: null });
      change(path, { opened, error: null, isGone: false });
      if (line) works.get(path)?.editor.goTo(line, column ?? 1);
    } catch (error) {
      if (turns.get(path) === turn) change(path, { error: (error as Error).message });
    }
  }

  /** What stands on the disk may be another text now. One with unsaved words is never changed under the person's hands: the next save asks. */
  async function renew(path: string): Promise<void> {
    const tab = tabOf(path);
    if (!tab?.opened) return void (tab && read(path));
    const its = works.get(path);
    const part = tab.opened.kind === 'text' ? tab.opened.part : null;
    if (part) return;
    const turn = turns.get(path)!;
    let opened: Opened;
    try {
      opened = await askCore<Opened>(wayTo(of, 'files/open', { path }));
    } catch (error) {
      if (error instanceof Declined && error.code === 'gone' && turns.get(path) === turn) change(path, { isGone: true });
      return;
    }
    if (turns.get(path) !== turn || !tabOf(path)) return;
    const now = textIn(opened);
    const before = textIn(tabOf(path)!.opened!);
    if (!its?.saver || !now || !before) {
      if (opened.changedAt !== tab.opened.changedAt || opened.size !== tab.opened.size) await read(path);
      return;
    }
    if (tab.isGone) change(path, { isGone: false });
    if (!its.saver.isSafe() || its.saver.hash() === now.version.hash) return;
    its.editor.take(now.text);
    its.saver.tookTheirs(now.version.hash);
    change(path, { opened, changedAt: Date.now() });
  }

  function select(path: string): void {
    const before = desk.shown && works.get(desk.shown);
    // Leaving is a reason to save at once.
    if (before && desk.shown !== path) void before.saver?.now();
    become({ shown: path });
  }

  function openFile(path: string, { line = null, column = null, keep = false }: Where = {}): void {
    const there = tabOf(path);
    const tree = reveal(desk.tree, path);
    if (there) {
      become({ tree });
      if (line) change(path, { view: 'source' });
      if (keep && there.isLook) change(path, { isLook: false });
      select(path);
      const part = there.opened?.kind === 'text' ? there.opened.part : null;
      if (line && part) void read(path, { line, column });
      else if (line) works.get(path)?.editor.goTo(line, column ?? 1);
      return;
    }
    const old = desk.tabs.find((tab) => tab.isLook && (works.get(tab.path)?.saver?.isSafe() ?? true));
    const tab: Tab = { path, isLook: !keep, opened: null, error: null, save: { is: 'saved' }, isGone: false, changedAt: null, view: line ? 'source' : 'page' };
    if (old) forget(old.path);
    const tabs = old ? desk.tabs.map((one) => (one === old ? tab : one)) : [...desk.tabs, tab];
    become({ tree, tabs });
    select(path);
    void read(path, { line, column });
  }

  function forget(path: string): void {
    const its = works.get(path);
    its?.saver?.end();
    its?.editor.end();
    works.delete(path);
    turns.delete(path);
  }

  /** False: something in it could not be saved, and it stays. */
  async function close(path: string, evenLost = false): Promise<boolean> {
    if (!evenLost && !((await works.get(path)?.saver?.now()) ?? true)) return false;
    const at = desk.tabs.findIndex((tab) => tab.path === path);
    if (at < 0) return true;
    forget(path);
    const tabs = desk.tabs.filter((tab) => tab.path !== path);
    become({ tabs, shown: desk.shown === path ? (tabs[Math.min(at, tabs.length - 1)]?.path ?? null) : desk.shown });
    return true;
  }

  /** What failed while nobody looked, perhaps because the chat it was asked for is gone. */
  function tryAgain(): void {
    readAgain([...desk.tree.folders].filter(([, { error }]) => error).map(([path]) => path));
    for (const { path, opened, error, save } of desk.tabs) {
      if (error && !opened) void read(path);
      if (save.is === 'failed' && savesByItself()) void works.get(path)?.saver?.now();
    }
  }

  const post = <T,>(what: string, body: unknown) => askCore<T>(wayTo(of, `files/${what}`), { method: 'POST', body });
  const inside = (folder: string, name: string) => (folder === '' ? name : `${folder}/${name}`);
  /** The open files of a place that is to go elsewhere, once what is unsaved in them goes along. One that cannot be saved is shown, with what can be done about it. */
  async function savedIn(place: string): Promise<Tab[]> {
    const mine = desk.tabs.filter((tab) => tab.path === place || tab.path.startsWith(`${place}/`));
    for (const { path } of mine) {
      if ((await works.get(path)?.saver?.now()) ?? true) continue;
      select(path);
      const save = tabOf(path)?.save;
      throw new Error(`${nameOf(path)}: ${save?.is === 'failed' ? t('file.notSaved', { why: save.text }) : t('file.changedUnder')}`);
    }
    return mine;
  }

  return {
    get of(): FilesOf {
      return of;
    },
    /** The chat it asks for from now on: the one that shows it, for the one before may be deleted. */
    askFor: (next: FilesOf): void => void (of = next),
    now: () => desk,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      // Nobody told it what happened while nobody looked.
      if (listeners.size === 1 && desk.tabs.length > 0) {
        for (const { path } of desk.tabs) void renew(path);
        readAgain([...desk.tree.folders.keys()]);
      }
      readFolders();
      tryAgain();
      return () => listeners.delete(listener);
    },
    editorOf: (path: string): Editor | undefined => works.get(path)?.editor,
    setTree: (tree: Tree): void => become({ tree }),
    readMore: (folder: string, from: number): void => void readFolder(folder, from),
    foldAll: (): void => become({ tree: closeAll(desk.tree) }),
    renewFolders(): void {
      const [asked, tree] = refresh(desk.tree);
      become({ tree });
      readAgain(asked);
    },
    /** What the core says has changed: folders that are seen, files that are open. */
    changed(paths: string[]): void {
      readAgain(paths.filter((path) => desk.tree.folders.has(path)));
      for (const path of paths) if (tabOf(path)) void renew(path);
    },
    openFile,
    select,
    close,
    keep: (path: string): void => change(path, { isLook: false }),
    show: (path: string, view: Tab['view']): void => change(path, { view }),
    again: (path: string): void => void read(path),
    /** The next part of a large file, or the one before. */
    turn(path: string, to: 'next' | 'before'): void {
      const tab = tabOf(path);
      const part = tab?.opened?.kind === 'text' ? tab.opened.part : null;
      if (!tab || !part) return;
      const lines = Math.max(1, (part.next?.line ?? part.line + 5000) - part.line);
      const spot = to === 'next' ? part.next : { line: Math.max(1, part.line - lines) };
      if (spot) void read(path, {}, spot);
    },
    save: (path: string): Promise<boolean> => works.get(path)?.saver?.now() ?? Promise.resolve(true),
    saveAll: (): void => works.forEach(({ saver }) => void saver?.now()),
    isShown: (): boolean => listeners.size > 0,
    end: (): void => [...works.keys()].forEach(forget),
    isSafe: (): boolean => [...works.values()].every(({ saver }) => saver?.isSafe() ?? true),
    /** The disk has another text, or none, and the person wants theirs. False: it is not the text they were told of any more, or it could not be saved. */
    async keepMine(path: string): Promise<boolean> {
      const its = works.get(path)!;
      if (!its.saver) return true;
      const seen = tabOf(path)?.isGone ? undefined : its.seen;
      its.seen = undefined;
      // One that was gone and is back is another one, which the core says of the version this text stands on.
      const isBack = seen === undefined && (await askCore<Opened>(wayTo(of, 'files/open', { path })).catch(() => null)) !== null;
      return its.saver.keepMine(seen ?? (isBack ? its.saver.hash() : null));
    },
    async takeTheirs(path: string): Promise<void> {
      const its = works.get(path)!;
      const opened = await askCore<Opened>(wayTo(of, 'files/open', { path }));
      const now = textIn(opened);
      if (!now) return;
      its.seen = undefined;
      its.editor.take(now.text);
      its.saver?.tookTheirs(now.version.hash);
      change(path, { opened });
    },
    /** What stands on the disk, to be compared with what is here. */
    async theirs(path: string): Promise<string> {
      const now = textIn(await askCore<Opened>(wayTo(of, 'files/open', { path })));
      const its = works.get(path);
      if (its) its.seen = now?.version.hash;
      return now?.text ?? '';
    },

    async newFile(folder: string, name: string): Promise<void> {
      const path = inside(folder, name);
      await post('save', { path, text: '', encoding: 'utf-8', hash: null });
      openFile(path, { keep: true });
      readAgain([folderOf(path)]);
    },
    async newFolder(folder: string, name: string): Promise<void> {
      const { path } = await post<{ path: string }>('new-folder', { path: inside(folder, name) });
      become({ tree: openFolder(reveal(desk.tree, path), path) });
      readAgain([folderOf(path)]);
    },
    async move(from: string, to: string): Promise<void> {
      const mine = await savedIn(from);
      const { path } = await post<{ path: string }>('move', { from, to });
      const shown = desk.shown;
      for (const tab of mine) await close(tab.path, true);
      for (const tab of mine) openFile(path + tab.path.slice(from.length), { keep: true });
      if (shown && !mine.some((tab) => tab.path === shown)) select(shown);
      become({ tree: reveal(desk.tree, path) });
      readAgain([folderOf(from), folderOf(path)]);
    },
    async copy(from: string): Promise<void> {
      const { path } = await post<{ path: string }>('copy', { from, to: from, exists: 'both' });
      become({ tree: reveal(desk.tree, path) });
      readAgain([folderOf(from)]);
    },
    /** Gives back what brings it back; null: it lies in the bin of the system. */
    async remove(path: string): Promise<(() => Promise<void>) | null> {
      const mine = await savedIn(path);
      const { id } = await post<{ id: string | null }>('delete', { path });
      for (const tab of mine) await close(tab.path, true);
      readAgain([folderOf(path)]);
      return id === null ? null : async () => {
        await post('restore', { id });
        readAgain([folderOf(path)]);
      };
    },
  };
}

function textIn(opened: Opened): { text: string; version: Version } | null {
  if (opened.kind === 'text') return opened.version && { text: opened.text, version: opened.version };
  return 'source' in opened && opened.source ? opened.source : null;
}

/** The one looked at last stands last. */
const desks = new Map<string, FilesDesk>();
const mostDesks = 20;
const keyOf = ({ projectId, chatId }: FilesOf, folder: string) => `${projectId} ${chatId ?? ''} ${folder}`;
/**
 * The same one whenever this chat looks at this folder again, unless many others were since and nothing in it is unsaved. Each chat has its own, also in one folder:
 * what is opened beside one changes nothing beside another. `isGone`: whether a chat was deleted. Its unsaved words go to the next chat that opens the folder.
 */
export function deskOf(of: FilesOf, folder: string, { isGone = () => false, ...parts }: Parameters<typeof createDesk>[1] & { isGone?: (chatId: string) => boolean }): FilesDesk {
  const own = keyOf(of, folder);
  if (of.chatId && projectOfNew(of.chatId) !== null) isNameOfNext(of.chatId);
  const before = keyOf({ ...of, chatId: (of.chatId && nameBefore(of.chatId)) ?? of.chatId }, folder);
  const orphan = [...desks.keys()].find((one) => {
    const { of: its, isSafe } = desks.get(one)!;
    return its.projectId === of.projectId && one === keyOf(its, folder) && its.chatId !== undefined && isGone(its.chatId) && !isSafe();
  });
  const key = desks.has(own) ? own : desks.has(before) ? before : (orphan ?? own);
  if (orphan !== undefined && orphan !== key) {
    // Nobody can come back to those words, and there is no room for them here: then they belong on the disk.
    desks.get(orphan)!.askFor(of);
    desks.get(orphan)!.saveAll();
  }
  const there = desks.get(key) ?? createDesk(of, parts);
  there.askFor(of);
  desks.delete(key);
  for (const [other, desk] of desks) {
    if (desks.size < mostDesks) break;
    if (desk.isShown() || !desk.isSafe()) continue;
    desk.end();
    desks.delete(other);
  }
  desks.set(own, there);
  return there;
}
/** Whether a text would be lost if the page of the browser went now. */
export const allSafe = (): boolean => [...desks.values()].every((desk) => desk.isSafe());
export const saveAll = (): void => desks.forEach((desk) => desk.saveAll());
