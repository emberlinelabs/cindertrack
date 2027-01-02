import { useVirtualizer } from '@tanstack/react-virtual';
import { ChevronDown, ChevronRight, Ellipsis, File, Link2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Button } from '../parts/button.tsx';
import { useContextMenu } from '../parts/context-menu.tsx';
import { useInText } from '../parts/in-text.ts';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { number, t } from '../words/words.ts';
import { folderOf, type FilesDesk } from './desk.ts';
import { visible } from '../../protocol/visible.ts';
import { confirmsWord } from './match.ts';
import { close, moveBy, open, rowsOf, type Act, type Row, type Tree } from './tree.ts';
import './folders.css';

export type GitState = 'new' | 'edit';
/** A name that is being written: of something new in a folder, or of what is there already, with its whole way. */
export type Naming = { is: 'file' | 'folder'; folder: string } | { is: 'move'; path: string };

interface FoldersProps {
  desk: FilesDesk;
  tree: Tree;
  shown: string | null;
  git: ReadonlyMap<string, GitState>;
  naming: Naming | null;
  onNamed: (name: string | null) => void;
  menuOf: (path: string, isFolder: boolean) => (MenuItem | 'line')[];
  onDrop: (folder: string, data: DataTransfer) => void;
}

const heightNow = () => (matchMedia('(width < 760px), (pointer: coarse)').matches ? 44 : 26);

/** The folders and files of the project. Only the rows that are seen are in the page, however many there are. */
export function Folders({ desk, tree, shown, git, naming, onNamed, menuOf, onDrop }: FoldersProps) {
  const box = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => rowsOf(tree), [tree]);
  const [over, setOver] = useState<string | null>(null);
  const inText = useInText();
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => box.current, estimateSize: () => inText(heightNow()),overscan: 12, getItemKey: (index) => rows[index]!.key });
  const at = rows.findIndex(({ key }) => key === tree.at);
  const { scrollToIndex } = virtual;
  // Only this list moves, never what surrounds it.
  useEffect(() => {
    if (at >= 0) scrollToIndex(at, { align: 'auto' });
  }, [at, scrollToIndex]);

  function carryOut(act: Act): void {
    if ('open' in act) desk.openFile(act.open, { keep: act.keep });
    else if ('more' in act) desk.readMore(act.more, act.from);
    else desk.setTree(open(desk.now().tree, act.again));
  }
  /** A letter goes on to the next one whose name begins with it. */
  function byLetter(key: string): { tree: Tree; act?: Act } | null {
    if (key.length !== 1 || key === ' ') return null;
    const next = [...rows.slice(at + 1), ...rows.slice(0, at + 1)].find((row) => row.is === 'entry' && row.entry.name.toLowerCase().startsWith(key.toLowerCase()));
    return next ? { tree: { ...desk.now().tree, at: next.key } } : null;
  }
  function press(event: KeyboardEvent): void {
    if (event.target !== box.current || event.metaKey || event.ctrlKey || event.altKey || (event.key === 'Enter' && confirmsWord(event.nativeEvent))) return;
    const moved = moveBy(desk.now().tree, event.key) ?? byLetter(event.key);
    if (!moved) return;
    event.preventDefault();
    event.stopPropagation();
    desk.setTree(moved.tree);
    if (moved.act) carryOut(moved.act);
  }
  const folderAt = (target: EventTarget) => {
    const row = (target as Element).closest<HTMLElement>('[data-path]');
    return row ? (row.dataset.folder !== undefined ? row.dataset.path! : folderOf(row.dataset.path!)) : '';
  };
  const drag = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setOver(folderAt(event.target));
  };
  const isNew = naming && naming.is !== 'move' ? naming : null;
  const { onContextMenu, menu } = useContextMenu(t('file.folders'), (target) => {
    // By its key it is for the row the keyboard stands on.
    const row = target === box.current ? rows[at] : rows.find(({ key }) => key === target.closest<HTMLElement>('[data-path]')?.dataset.path);
    if (row?.is !== 'entry') return null;
    desk.setTree({ ...desk.now().tree, at: row.key });
    return menuOf(row.key, row.isOpen !== null);
  });
  return (
    <>
      {isNew && <NameField label={t(isNew.is === 'file' ? 'file.newFileIn' : 'file.newFolderIn', { folder: isNew.folder || t('file.project') })} first="" onDone={onNamed} />}
      <div
        className="folders" ref={box} role="tree" tabIndex={0} aria-label={t('file.folders')} aria-activedescendant={at >= 0 ? idOf(rows[at]!.key) : undefined} data-over={over === '' || undefined}
        onKeyDown={press} onContextMenu={onContextMenu} onDragOver={drag} onDragLeave={(event) => event.currentTarget.contains(event.relatedTarget as Node) || setOver(null)}
        onDrop={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          setOver(null);
          onDrop(folderAt(event.target), event.dataTransfer);
        }}
      >
        <div ref={(element) => { if (element) element.style.height = `${virtual.getTotalSize()}px`; }}>
          {virtual.getVirtualItems().map(({ index, start }) => {
            const row = rows[index]!;
            if (naming?.is === 'move' && row.key === naming.path) return <Placed key={row.key} top={start}><NameField label={t('file.newPlace')} first={naming.path} onDone={onNamed} /></Placed>;
            return (
              <Line
                key={row.key} row={row} top={start} isOn={row.key === shown} isAt={index === at} isOver={over !== null && over !== '' && row.key === over}
                git={git.get(row.key)} menuOf={menuOf}
                onPress={(keep) => {
                  if (row.is === 'entry' && row.isOpen !== null) return desk.setTree({ ...(row.isOpen ? close(tree, row.key) : open(tree, row.key)), at: row.key });
                  desk.setTree({ ...desk.now().tree, at: row.key });
                  if (row.is === 'entry' && row.entry.kind === 'file') carryOut({ open: row.key, keep });
                  if (row.is === 'more') carryOut({ more: row.folder, from: row.from });
                  if (row.is === 'failed') carryOut({ again: row.folder });
                }}
              />
            );
          })}
        </div>
        {menu}
      </div>
    </>
  );
}

const idOf = (key: string) => `file ${key}`.replaceAll(/\s/g, '_');

function Placed({ top, children }: { top: number; children: ReactNode }) {
  return <div className="placed" ref={(element) => { if (element) element.style.translate = `0 ${top}px`; }}>{children}</div>;
}

interface LineProps {
  row: Row;
  top: number;
  isOn: boolean;
  isAt: boolean;
  isOver: boolean;
  git: GitState | undefined;
  menuOf: FoldersProps['menuOf'];
  onPress: (keep: boolean) => void;
}

function Line({ row, top, isOn, isAt, isOver, git, menuOf, onPress }: LineProps) {
  const entry = row.is === 'entry' ? row.entry : null;
  const isFolder = row.is === 'entry' && row.isOpen !== null;
  const canOpen = entry?.kind !== 'other';
  const words =
    row.is === 'entry' ? visible(row.entry.name, true)
    : row.is === 'more' ? t('file.more', { count: number(row.left) })
    : row.is === 'failed' ? `${row.text} ${t('state.tryAgain')}`
    : t(row.is === 'reading' ? 'file.reading' : 'file.empty');
  return (
    <div
      className="placed file-row" id={idOf(row.key)} role="treeitem" aria-level={row.depth + 1} aria-expanded={isFolder ? row.isOpen! : undefined} aria-selected={isOn}
      aria-posinset={row.is === 'entry' ? row.place : undefined} aria-setsize={row.is === 'entry' ? row.of : undefined} aria-disabled={!canOpen || undefined}
      data-is={row.is} data-path={entry ? row.key : undefined} data-folder={isFolder ? '' : undefined} data-ignored={entry?.ignored || undefined} data-at={isAt || undefined} data-over={isOver || undefined}
      title={entry?.link ? `${entry.name} → ${entry.link.to}` : undefined}
      ref={(element) => {
        if (!element) return;
        element.style.translate = `0 ${top}px`;
        element.style.setProperty('--depth', String(row.depth));
      }}
      onClick={(event) => { if (!(event.target as Element).closest('.over-of')) onPress(event.detail > 1); }}
    >
      <span className="lead">{isFolder ? (row.isOpen ? <ChevronDown className="small" /> : <ChevronRight className="small mirrored" />) : entry ? entry.link ? <Link2 /> : <File /> : null}</span>
      <bdi>{words}</bdi>
      {git && <small>{t(git === 'new' ? 'file.isNew' : 'file.isEdited')}</small>}
      {entry && isAt && <Menu button={<Button icon={Ellipsis} hint={t('shell.more')} />} items={menuOf(row.key, isFolder)} />}
    </div>
  );
}

/** Enter takes the name, Esc and leaving it empty mean no. */
function NameField({ label, first, onDone }: { label: string; first: string; onDone: (name: string | null) => void }) {
  const [text, setText] = useState(first);
  const isOver = useRef(false);
  const done = (name: string | null) => {
    if (isOver.current) return;
    isOver.current = true;
    onDone(name && name !== first ? name : null);
  };
  return (
    <input
      className="file-name" aria-label={label} placeholder={label} value={text} autoComplete="off" autoCapitalize="off" spellCheck={false}
      ref={(field) => {
        if (!field || field === document.activeElement) return;
        field.focus();
        // The name without its folders and its ending is what one mostly changes.
        const from = first.lastIndexOf('/') + 1;
        const dot = first.lastIndexOf('.');
        field.setSelectionRange(from, dot > from ? dot : first.length);
      }}
      onChange={(event) => setText(event.target.value)} onBlur={() => done(text.trim())}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter' && !confirmsWord(event.nativeEvent)) done(text.trim());
        if (event.key === 'Escape') done(null);
      }}
    />
  );
}
