import { useVirtualizer } from '@tanstack/react-virtual';
import { ChevronDown, ChevronRight, ChevronsUpDown, Ellipsis, UnfoldVertical } from 'lucide-react';
import { FileSign } from '../parts/file-sign.tsx';
import { useEffect, useImperativeHandle, useMemo, useRef, useSyncExternalStore, type KeyboardEvent, type ReactNode, type Ref, type RefObject } from 'react';
import type { Listed } from '../../protocol/git.ts';
import { newId } from '../../protocol/ids.ts';
import { visible } from '../../protocol/visible.ts';
import { confirmsWord } from '../files/match.ts';
import { Button } from '../parts/button.tsx';
import type { CodePiece } from '../parts/code-pieces.ts';
import { Pieces } from '../parts/code.tsx';
import { useInText } from '../parts/in-text.ts';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { facts, number, t } from '../words/words.ts';
import { nothing, pairsOf, type Diff, type Diffs, type Flat } from './diffs.ts';
import { placeOf, runOf, seenOf, type Row } from './hunks.ts';
import type { Remark } from './remarks.ts';
import type { Span } from './words.ts';
import './diff-list.css';

export type OneFile = Pick<Listed, 'path' | 'from' | 'how' | 'added' | 'removed' | 'binary' | 'conflict' | 'mark'> & Partial<Pick<Listed, 'type' | 'runs' | 'onlySpace'>>;

/**
 * Folded at first. Not because it is slow, which on a slow phone begins at 3,000 lines, but because it lies in the way of the next file: a thumb
 * needs some ten hard swipes to get past 1,000.
 */
export const isLong = ({ added, removed }: Pick<OneFile, 'added' | 'removed'>): boolean => (added ?? 0) + (removed ?? 0) > 1000;

export interface DiffListProps {
  files: OneFile[];
  diffs: Diffs;
  isFolded: (file: OneFile) => boolean;
  onFold: (path: string, folded: boolean) => void;
  isPaired: boolean;
  /** Without it a long line goes on past the edge, and one moves along it. */
  isWrapped?: boolean;
  remarks: Remark[];
  onRemarks: (change: (now: Remark[]) => Remark[]) => void;
  onSend: (some: Remark[]) => void;
  menuOf: (file: OneFile) => (MenuItem | 'line')[];
  /** The box that says a file is seen, or goes with the commit. */
  tickOf?: (file: OneFile) => ReactNode;
  pictureOf: (file: OneFile, side: 'old' | 'new') => string;
  /** The file that stands at the top now. */
  onAt: (path: string) => void;
  /** To a file, or to a remark in it. */
  goTo: Ref<(path: string, remark?: string) => void>;
  /** To the next place where lines were changed, or with -1 to the one before. */
  step?: Ref<(by: 1 | -1) => void>;
}

const heights: Record<Flat['is'], number> = { file: 34, line: 20, hidden: 26, said: 34, note: 56, picture: 200, wait: 0 };
const headHeight = () => (matchMedia('(width < 760px)').matches ? 44 : 34);
const isPicture = (path: string) => /\.(?:png|jpe?g|gif|webp|bmp|ico|avif)$/i.test(path);

/** What stands below each other for one file: its head, its lines, and the remarks under them. Those whose line is gone stand right under the head. */
export function flatOf(file: OneFile, diff: Diff, isFolded: boolean, isPaired: boolean, remarks: Remark[]): Flat[] {
  const { path } = file;
  const name: Flat = { is: 'file', key: path, path };
  if (isFolded) return [name];
  const said = (text: string, again = false): Flat => ({ is: 'said', key: `${path}//said`, path, text, again });
  if (diff.error && !diff.file) return [name, said(diff.error, true)];
  if (!diff.file && (diff.mark === '' || diff.isLoading)) return [name, { is: 'wait', key: `${path}//wait`, path }];

  const { rows } = diff;
  /** Remarks by the place of the last row they are about. */
  const under = new Map<number, string[]>();
  for (const one of remarks) {
    const at = placeOf(rows, one);
    if (at >= 0 || one.text.trim()) under.set(at, [...(under.get(at) ?? []), one.id]);
  }
  const notesAt = (at: number) => (under.get(at) ?? []).map((note): Flat => ({ is: 'note', key: `${path}//note ${note}`, path, note, isLost: at < 0 }));
  const head = [name, ...notesAt(-1)];
  if (!diff.file) return [...head, said(t('change.nothingLeft'))];
  const { binary, left, how, modes, hunks } = diff.file;
  if (binary) return [...head, isPicture(path) ? { is: 'picture', key: `${path}//picture`, path } : said(t('change.binary'))];
  const notes: Flat[] = [];
  if (modes.old && modes.new && modes.old !== modes.new) notes.push(said(modes.new === '100755' ? t('change.runsNow') : modes.old === '100755' ? t('change.runsNoMore') : t('change.otherKind')));
  if (hunks.length === 0 && notes.length === 0) return [...head, said(how === 'move' && diff.file.from ? t('change.onlyMoved', { from: diff.file.from }) : file.type === 'submodule' ? t('change.submodule') : t('change.emptyFile'))];

  const lines: Flat[] = [];
  const add = (left: number | null, right: number | null, key: number) => {
    lines.push({ is: 'line', key: `${path}//${key}`, path, left, right });
    for (const at of new Set([left, right])) if (at !== null) lines.push(...notesAt(at));
  };
  if (isPaired) pairsOf(rows).forEach(({ left: a, right: b, hidden }) => (hidden ? lines.push({ is: 'hidden', key: `${path}//h${a}`, path, at: a! }) : add(a, b, (a ?? b)!)));
  else rows.forEach((row, at) => (row.kind === 'hidden' ? lines.push({ is: 'hidden', key: `${path}//h${at}`, path, at }) : add(at, null, at)));
  return [...head, ...notes, ...lines, ...(left > 0 ? [{ is: 'said', key: `${path}//left`, path, text: t('change.linesLeft', { count: number(left) }) } satisfies Flat] : [])];
}

/** Where lines were changed, each run of them by its first. A file whose lines are still on their way, or that is folded, counts as one. */
export function placesOf(flat: Flat[], rowsOf: (path: string) => Row[]): number[] {
  const isChanged = (one: Flat | undefined) => one?.is === 'line' && [one.left, one.right].some((at) => { const row = at === null ? undefined : rowsOf(one.path)[at]; return row !== undefined && row.kind !== 'hidden' && row.kind !== 'kept'; });
  return flat.flatMap((one, at) => (one.is === 'wait' || (one.is === 'file' && flat[at + 1]?.path !== one.path) || (isChanged(one) && !(isChanged(flat[at - 1]) && flat[at - 1]!.path === one.path)) ? [at] : []));
}

/** All differences below each other. Only what is near the eye is in the page and asked for, so a file of a million lines costs as much as one of a hundred. */
export function DiffList(props: DiffListProps) {
  const { files, diffs, isFolded, onFold, isPaired, isWrapped = true, remarks, onRemarks, menuOf, tickOf, onAt, goTo, step } = props;
  const box = useRef<HTMLDivElement>(null);
  const version = useSyncExternalStore(diffs.subscribe, diffs.version);
  const made = useRef(new Map<string, { diff: Diff; folded: boolean; paired: boolean; file: OneFile; remarks: string; flat: Flat[] }>());
  const byPath = useMemo(() => new Map(files.map((file) => [file.path, file])), [files]);
  const flat = useMemo(() => {
    void version;
    return files.flatMap((file) => {
      const mine = remarks.filter(({ path }) => path === file.path);
      const sign = mine.map(({ id, side, last }) => `${id}${side}${last}`).join();
      const [diff, folded] = [diffs.of(file.path), isFolded(file)];
      const before = made.current.get(file.path);
      // Of a file nothing has happened to the lines are not laid out again.
      if (before && before.diff === diff && before.folded === folded && before.paired === isPaired && before.file === file && before.remarks === sign) return before.flat;
      const next = flatOf(file, diff, folded, isPaired, mine);
      made.current.set(file.path, { diff, folded, paired: isPaired, file, remarks: sign, flat: next });
      return next;
    });
  }, [files, diffs, version, isFolded, isPaired, remarks]);
  // The numbers go with the lines: what is sent names those of now.
  useEffect(() => {
    const moved = new Map(remarks.flatMap((one) => {
      const row = diffs.of(one.path).rows[placeOf(diffs.of(one.path).rows, one)];
      const by = row && row.kind !== 'hidden' ? row[one.side]! - one.last : 0;
      return by === 0 ? [] : [[one.id, by] as const];
    }));
    if (moved.size > 0) onRemarks((now) => now.map((one) => ({ ...one, first: Math.max(1, one.first + (moved.get(one.id) ?? 0)), last: one.last + (moved.get(one.id) ?? 0) })));
  }, [diffs, version, remarks, onRemarks]);
  const lost = new Set(flat.flatMap((one) => (one.is === 'note' && one.isLost ? [one.note] : [])));

  const inText = useInText();
  const virtual = useVirtualizer({
    count: flat.length, getScrollElement: () => box.current, overscan: 20, getItemKey: (index) => flat[index]!.key,
    estimateSize: (index) => {
      const one = flat[index]!;
      if (one.is !== 'wait') return inText(heights[one.is]);
      const { added, removed } = byPath.get(one.path)!;
      return inText(Math.max(60, Math.min(((added ?? 0) + (removed ?? 0) + 8) * 20, 1500)));
    },
  });
  // Every line has another height then.
  useEffect(() => virtual.measure(), [isWrapped, virtual]);
  const items = virtual.getVirtualItems();
  // As wide as the longest line that was seen of the files that are here: then all grounds end on one edge. A tab is two wide.
  const seen = useRef(new Map<string, number>());
  if (!isWrapped) {
    for (const { index } of items) {
      const one = flat[index]!;
      if (one.is !== 'line') continue;
      const { rows } = diffs.of(one.path);
      for (const at of [one.left, one.right]) {
        const row = at === null ? undefined : rows[at];
        if (!row || row.kind === 'hidden') continue;
        const text = seenOf(row);
        seen.current.set(one.path, Math.max(seen.current.get(one.path) ?? 0, text.length + text.split('\t').length - 1));
      }
    }
  }
  const top = box.current?.scrollTop ?? 0;
  const first = items.find(({ end }) => end > top + 1)?.index ?? 0;
  const topFile = flat[first]?.path;
  // The head of the next file pushes the one that sticks out of the way.
  const nextHead = items.find(({ index, start }) => start > top && flat[index]!.is === 'file');
  const pushed = nextHead ? Math.min(0, nextHead.start - top - inText(headHeight())) : 0;
  useEffect(() => {
    if (topFile !== undefined) onAt(topFile);
  }, [topFile, onAt]);

  // What is near is asked for; what is gone by again waits its turn or is dropped.
  const near = [...new Set(items.map(({ index }) => flat[index]!.path))].filter((path) => !isFolded(byPath.get(path)!));
  const wanted = near.map((path) => `${path}\0${byPath.get(path)!.mark}`).join('\n');
  useEffect(() => {
    for (const path of near.toReversed()) diffs.want(path, byPath.get(path)!.from, byPath.get(path)!.mark);
    // eslint-disable-next-line -- `wanted` says all that matters of `near`
  }, [diffs, wanted]);

  /** A remark stands under its line only once the lines of its file are here. */
  const toRemark = useRef<string | null>(null);
  const placeOfRemark = (id: string | null) => flat.findIndex((one) => one.is === 'note' && one.note === id);
  useImperativeHandle(goTo, () => (path: string, remark?: string) => {
    const at = remark === undefined ? -1 : placeOfRemark(remark);
    toRemark.current = at < 0 ? (remark ?? null) : null;
    const index = at < 0 ? flat.findIndex((one) => one.path === path && one.is === 'file') : at;
    if (index >= 0) virtual.scrollToIndex(index, { align: at < 0 ? 'start' : 'center' });
  }, [flat, virtual]);
  useEffect(() => {
    const at = toRemark.current === null ? -1 : placeOfRemark(toRemark.current);
    if (at < 0) return;
    toRemark.current = null;
    virtual.scrollToIndex(at, { align: 'center' });
  }, [flat, virtual]);

  /** Where one went last: as long as that is in sight one goes on from there. */
  const stepped = useRef<string | null>(null);
  useImperativeHandle(step, () => (by: 1 | -1) => {
    const [from, high] = [box.current!.scrollTop, box.current!.clientHeight];
    const seenNow = virtual.getVirtualItems().filter(({ start, end }) => end > from && start < from + high);
    const at = seenNow.find(({ key }) => key === stepped.current)?.index ?? (by === 1 ? (seenNow[0]?.index ?? 0) - 1 : (seenNow[0]?.index ?? 0));
    const places = placesOf(flat, (path) => diffs.of(path).rows);
    const next = by === 1 ? places.find((place) => place > at) : places.findLast((place) => place < at);
    if (next === undefined) return;
    stepped.current = flat[next]!.key;
    // Lines that are on their way come from its place on: at the top, the next step begins with the first of them.
    virtual.scrollToIndex(next, { align: flat[next]!.is === 'wait' ? 'start' : 'center' });
  }, [flat, virtual, diffs]);

  /** The remark whose number was just pressed. */
  const picked = useRef<string | null>(null);
  /** A press on a number begins a remark, or takes the one that has no words yet up to here. */
  function pick(path: string, at: number): void {
    const { rows } = diffs.of(path);
    onRemarks((now) => {
      const open = now.find((one) => one.path === path && one.text === '');
      const from = open ? rows.findIndex((row) => row.kind !== 'hidden' && row[open.side] === open.first && (open.side === 'old') === (row.kind === 'removed')) : -1;
      const run = (from >= 0 && from !== at && runOf(rows, from, at)) || runOf(rows, at, at);
      if (!run) return now;
      const { side, first: begin, last, rows: [, bottom] } = run;
      const id = open?.id ?? newId();
      picked.current = id;
      return [...now.filter((one) => one !== open), { id, path, side, first: begin, last, text: '', code: (rows[bottom] as Row & { kind: 'kept' }).text }];
    });
  }

  const head = (path: string, isStuck = false) => {
    const file = byPath.get(path);
    if (!file) return null;
    const folded = isFolded(file);
    return <FileHead file={file} isFolded={folded} isStuck={isStuck} menu={menuOf(file)} tick={tickOf?.(file)} onFold={() => {
      onFold(path, !folded);
      // The head stands above its lines and would go away with them.
      if (isStuck) virtual.scrollToIndex(flat.findIndex((one) => one.key === path), { align: 'start' });
    }} />;
  };
  const marked = useMemo(() => new Map(remarks.map((one) => [one.id, one])), [remarks]);
  return (
    <div className="diff-list" ref={box} tabIndex={0} role="region" aria-label={t('frame.changes')} data-paired={isPaired || undefined} data-long={!isWrapped || undefined} onKeyDown={goByNumber}>
      {topFile !== undefined && flat[first]!.is !== 'file' && <div className="stuck" ref={(element) => { if (element) element.style.translate = `0 ${pushed}px`; }}>{head(topFile, true)}</div>}
      <div className="all" ref={(element) => { if (!element) return; element.style.height = `${virtual.getTotalSize()}px`; element.style.setProperty('--longest', String(Math.max(0, ...files.map(({ path }) => seen.current.get(path) ?? 0)))); }}>
        {items.map(({ index, key, start }) => {
          const one = flat[index]!;
          return (
            <div key={key} className="placed" data-index={index} ref={(element) => {
              if (!element) return;
              element.style.translate = `0 ${start}px`;
              virtual.measureElement(element);
            }}>
              {one.is === 'file' ? head(one.path)
                : one.is === 'line' ? <Line diff={diffs.of(one.path)} left={one.left} right={one.right} isPaired={isPaired} remarks={remarks.filter(({ id }) => !lost.has(id))} path={one.path} isStop={flat[index - 1]?.is !== 'line'} onPick={(at) => pick(one.path, at)} />
                : one.is === 'hidden' ? <Hidden row={diffs.of(one.path).rows[one.at] as Row & { kind: 'hidden' }} onOpen={diffs.canOpen ? (side) => void diffs.open(one.path, diffs.of(one.path).rows[one.at] as Row & { kind: 'hidden' }, side) : null} />
                : one.is === 'note' ? <Note remark={marked.get(one.note)!} isLost={one.isLost} picked={picked} {...props} />
                : one.is === 'picture' ? <Pictures file={byPath.get(one.path)!} of={props.pictureOf} />
                : one.is === 'said' ? <p className="said-of-file">{one.text}{one.again && <Button kind="bare" label={t('state.tryAgain')} onPress={() => diffs.again(one.path)} />}</p>
                : <Waiting lines={(byPath.get(one.path)!.added ?? 0) + (byPath.get(one.path)!.removed ?? 0)} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Up and down go from number to number: Tab through each line of a long file would never end. */
function goByNumber(event: KeyboardEvent<HTMLElement>): void {
  const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
  const number = event.target as HTMLElement;
  if (by === 0 || !number.matches('.ln > button')) return;
  event.preventDefault();
  const all = [...event.currentTarget.querySelectorAll<HTMLElement>('.ln > button')];
  all[all.indexOf(number) + by]?.focus();
}

/** The lines of all of them. */
export const sumOf = (files: Pick<OneFile, 'added' | 'removed'>[]) =>
  files.reduce<{ added: number; removed: number }>((all, file) => ({ added: all.added + (file.added ?? 0), removed: all.removed + (file.removed ?? 0) }), { added: 0, removed: 0 });

const cut = (path: string) => path.lastIndexOf('/') + 1;
export const FileCounts = ({ added, removed }: { added: number | null; removed: number | null }) => (
  <span className="file-counts" dir="ltr">
    <span data-plus>{added ? `+${number(added)}` : ''}</span>
    <span data-minus>{removed ? `−${number(removed)}` : ''}</span>
  </span>
);

function FileHead({ file, isFolded, isStuck, menu, tick, onFold }: { file: OneFile; isFolded: boolean; isStuck: boolean; tick: ReactNode; menu: (MenuItem | 'line')[]; onFold: () => void }) {
  const { path, from, how, conflict, added, removed } = file;
  const Icon = isFolded ? ChevronRight : ChevronDown;
  const word = conflict ? 'change.conflict' : how === 'new' ? 'change.isNew' : how === 'delete' ? 'change.isDeleted' : how === 'move' ? 'change.isMoved' : null;
  return (
    <div className="diff-file" data-stuck={isStuck || undefined}>
      <FileSign path={path} />
      <h3>
        <button type="button" aria-expanded={!isFolded} onClick={onFold} title={from ? `${from} → ${path}` : path}>
          <bdi>{path.slice(cut(path))}</bdi>
          <small><bdi>{facts(path.slice(0, Math.max(0, cut(path) - 1)), word && t(word))}</bdi></small>
          <Icon className={`small ${isFolded ? 'mirrored' : ''}`} />
        </button>
      </h3>
      <Menu button={<Button icon={Ellipsis} hint={t('shell.more')} />} items={menu} />
      <FileCounts added={added} removed={removed} />
      {tick}
    </div>
  );
}

/** In the place of lines that are on their way: as high as they are likely to be. */
function Waiting({ lines }: { lines: number }) {
  return <div className="diff-waits" aria-busy ref={(element) => { if (element) element.style.height = `${Math.max(60, Math.min((lines + 8) * 20, 1500)) / 16}rem`; }}><span>{t('change.reading')}</span></div>;
}

function Hidden({ row, onOpen }: { row: Row & { kind: 'hidden' }; onOpen: ((side: 'above' | 'below' | 'all') => void) | null }) {
  const count = row.last === null ? null : row.last - row.first + 1;
  const words = count === null ? t('change.toTheEnd') : t('change.linesSame', { count });
  if (!onOpen) return <p className="diff-hidden"><span className="lead"><ChevronsUpDown /></span>{words}</p>;
  // A short stretch opens as a whole, a long one step by step from the side one reads.
  const isLong = count === null || count > 40;
  return (
    <div className="diff-hidden">
      <button type="button" onClick={() => onOpen(isLong ? (row.first === 1 ? 'below' : 'above') : 'all')}><span className="lead"><ChevronsUpDown /></span>{words}{row.heading && <code>{visible(row.heading)}</code>}</button>
      {isLong && count !== null && <Button kind="bare" icon={UnfoldVertical} hint={t('change.openAll')} onPress={() => onOpen('all')} />}
    </div>
  );
}

/** The text of a line in its colours, with the words that changed in it marked. */
function marked(pieces: CodePiece[], spans: Span[]): ReactNode {
  if (spans.length === 0) return <Pieces pieces={pieces} />;
  const cuts = spans.flat();
  const parts: { isNew: boolean; pieces: CodePiece[] }[] = [];
  let at = 0;
  for (const piece of pieces) {
    const end = at + piece.text.length;
    const edges = [at, ...cuts.filter((edge) => edge > at && edge < end), end];
    for (let n = 0; n < edges.length - 1; n++) {
      const [from, to] = [edges[n]!, edges[n + 1]!];
      const isNew = spans.some(([begin, stop]) => from >= begin && from < stop);
      const part = { ...piece, text: piece.text.slice(from - at, to - at) };
      if (parts.at(-1)?.isNew === isNew) parts.at(-1)!.pieces.push(part);
      else parts.push({ isNew, pieces: [part] });
    }
    at = end;
  }
  return parts.map((part, index) => (part.isNew ? <mark key={index}><Pieces pieces={part.pieces} /></mark> : <Pieces key={index} pieces={part.pieces} />));
}

const signs = { kept: '', added: '+', removed: '−' };

interface LineProps {
  diff: Diff;
  left: number | null;
  right: number | null;
  isPaired: boolean;
  path: string;
  remarks: Remark[];
  /** Tab comes to its number, the first of a run of lines; up and down go on from there. */
  isStop: boolean;
  onPick: (at: number) => void;
}
function Line({ diff, left, right, isPaired, path, remarks, isStop, onPick }: LineProps) {
  const side = (at: number | null, which: 'old' | 'new') => {
    const row = at === null ? undefined : diff.rows[at];
    if (!row || row.kind === 'hidden') return <div className="ln" data-kind="none" />;
    const own = row.kind === 'removed' ? 'old' : 'new';
    const line = row[own]!;
    const isPicked = remarks.some((one) => one.path === path && one.side === own && line >= one.first && line <= one.last);
    const text = seenOf(row);
    const Words = row.kind === 'added' ? 'ins' : row.kind === 'removed' ? 'del' : 'span';
    return (
      <div className="ln" data-kind={row.kind} data-picked={isPicked || undefined}>
        <button type="button" tabIndex={isStop && (which === 'old' || left === null || !isPaired) ? 0 : -1} aria-label={t('change.remarkOn', { line })} onClick={() => onPick(at!)}>{isPaired ? row[which] : line}</button>
        <u aria-hidden>{signs[row.kind]}</u>
        <code><Words>{text ? marked(diff.colours?.[at!]?.length ? diff.colours[at!]! : [{ text }], diff.marks.get(at!) ?? []) : ' '}</Words>{row.cut && <small> {t('change.lineCut')}</small>}{row.noEnd && <small> {t('change.noLineEnd')}</small>}</code>
      </div>
    );
  };
  if (!isPaired) return side(left, 'new');
  return <div className="pair">{side(left, 'old')}{side(right, 'new')}</div>;
}

function Note({ remark, isLost, picked, remarks, onRemarks, onSend }: DiffListProps & { remark: Remark; isLost: boolean; picked: RefObject<string | null> }) {
  const { id, text, first, last, code } = remark;
  const field = useRef<HTMLTextAreaElement>(null);
  // It takes the focus as a number is pressed, but not when it scrolls back into sight or the lines above it move.
  useEffect(() => {
    if (picked.current !== id) return;
    picked.current = null;
    field.current?.focus({ preventScroll: true });
  });
  const drop = () => onRemarks((now) => now.filter((one) => one.id !== id));
  return (
    <div className="remark">
      {isLost && <p>{t('change.lineGone', { line: last })}{code?.trim() && <> <code dir="ltr">{code.trim()}</code></>}</p>}
      <textarea
        ref={field} rows={1} value={text} aria-label={t('change.remark', { lines: last > first ? `${first}-${last}` : `${first}` })} placeholder={last > first ? t('change.remark', { lines: `${first}-${last}` }) : t('change.writeRemark')}
        onChange={(event) => {
          const next = event.target.value;
          onRemarks((now) => now.map((one) => (one.id === id ? { ...one, text: next } : one)));
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            if (!text) drop();
            else field.current?.blur();
          }
          if (event.key !== 'Enter' || event.shiftKey || confirmsWord(event.nativeEvent)) return;
          event.preventDefault();
          if (event.metaKey || event.ctrlKey) onSend([remark]);
          else field.current?.blur();
        }}
        onBlur={() => { if (!text.trim() && remarks.some((one) => one.id === id && one.text.trim() === '' && one.text !== '')) drop(); }}
      />
      {text.trim() ? <Button label={t('change.sendOne')} onPress={() => onSend([remark])} /> : null}
      <Button kind="bare" label={t('change.dropRemark')} onPress={drop} />
    </div>
  );
}

function Pictures({ file, of }: { file: OneFile; of: DiffListProps['pictureOf'] }) {
  const sides = [...(file.how === 'new' ? [] : (['old'] as const)), ...(file.how === 'delete' ? [] : (['new'] as const))];
  return (
    <div className="diff-pictures">
      {sides.map((side) => (
        <figure key={side}>
          <img src={of(file, side)} alt={t(side === 'old' ? 'change.before' : 'change.after')} onLoad={({ currentTarget: { naturalWidth, naturalHeight, nextElementSibling } }) => {
            nextElementSibling!.textContent = `${t(side === 'old' ? 'change.before' : 'change.after')}, ${naturalWidth} × ${naturalHeight}`;
          }} />
          <figcaption>{t(side === 'old' ? 'change.before' : 'change.after')}</figcaption>
        </figure>
      ))}
    </div>
  );
}
export { nothing };
