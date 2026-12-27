import { ChevronRight, ChevronsUpDown } from 'lucide-react';
import { memo, useEffect, useMemo, useState, type ReactNode } from 'react';
import { z } from 'zod';
import type { Goal } from '../../protocol/goals.ts';
import { isTestFile } from '../../protocol/tests-of.ts';
import { rowsOf, seenOf, type Row } from '../changes/hunks.ts';
import { marksOf, type Span } from '../changes/words.ts';
import { useAsked } from '../live/use-asked.ts';
import { Button } from '../parts/button.tsx';
import { Pieces } from '../parts/code.tsx';
import type { CodePiece } from '../parts/code-pieces.ts';
import { Counts } from '../parts/counts.tsx';
import { FileSign } from '../parts/file-sign.tsx';
import { highlight } from '../parts/highlight.ts';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';
import './changes.css';

type File = Goal['files'][number];

const DifferenceSchema = z.object({
  hunks: z.array(z.object({ old: z.number(), new: z.number(), heading: z.string(), lines: z.array(z.string()), cut: z.array(z.number()) })),
  left: z.number(),
  binary: z.boolean(),
});

const signs = { kept: '', added: '+', removed: '−' };

/** The text of a line in its colours, with the words that changed in it marked. */
function marked(pieces: CodePiece[], spans: Span[]): ReactNode {
  const runs: { isNew: boolean; pieces: CodePiece[] }[] = [];
  let at = 0;
  for (const piece of pieces) {
    const [from, to] = [at, at + piece.text.length];
    const cuts = [...new Set([from, ...spans.flat().filter((cut) => cut > from && cut < to), to])].sort((x, y) => x - y);
    for (const [index, start] of cuts.slice(0, -1).entries()) {
      const isNew = spans.some(([begin, end]) => start >= begin && start < end);
      const part = { ...piece, text: piece.text.slice(start - from, cuts[index + 1]! - from) };
      if (runs.at(-1)?.isNew === isNew) runs.at(-1)!.pieces.push(part);
      else runs.push({ isNew, pieces: [part] });
    }
    at = to;
  }
  return runs.map((run, index) => (run.isNew ? <mark key={index}><Pieces pieces={run.pieces} /></mark> : <Pieces key={index} pieces={run.pieces} />));
}

const Line = memo(function Line({ row, pieces, spans = [] }: { row: Row; pieces: CodePiece[] | undefined; spans?: Span[] }) {
  // Nobody has counted the lines below the last change.
  if (row.kind === 'hidden') return row.last === null ? null : <p className="line-hidden"><ChevronsUpDown className="small" />{t('goal.linesSame', { count: row.last - row.first + 1 })}</p>;
  const { kind } = row;
  const text = seenOf(row);
  const Words = kind === 'added' ? 'ins' : kind === 'removed' ? 'del' : 'span';
  return (
    <div className="line" data-kind={kind}>
      <span className="line-number" aria-hidden>{row.new ?? row.old}</span>
      <span className="line-sign" aria-hidden>{signs[kind]}</span>
      <code><Words>{text ? marked(pieces?.length ? pieces : [{ text }], spans) : ' '}</Words></code>
    </div>
  );
});

/** The colours come after the words, line for line. Lines of both sides are read as one text: near enough for a piece of a file. */
function useColours(rows: Row[], path: string): CodePiece[][] | null {
  const [coloured, setColoured] = useState<{ of: Row[]; lines: CodePiece[][] | null }>();
  useEffect(() => {
    let isMeant = true;
    const text = rows.map(seenOf).join('\n');
    void highlight(text, path.slice(path.lastIndexOf('.') + 1)).then((lines) => isMeant && setColoured({ of: rows, lines }));
    return () => void (isMeant = false);
  }, [rows, path]);
  return coloured?.of === rows ? coloured.lines : null;
}

/** `within`: only what is around these lines of the file as it is now. */
export function Difference({ goalId, path, stamp, within }: { goalId: string; path: string; stamp: string; within?: [from: number, to: number] }) {
  const { value, error, again } = useAsked(DifferenceSchema, `/api/goals/${encodeURIComponent(goalId)}/changes?path=${encodeURIComponent(path)}`, stamp);
  const [from, to] = within ?? [0, Infinity];
  const rows = useMemo(() => rowsOf((value?.hunks ?? []).filter(({ new: first, lines }) => first <= to && first + lines.length >= from)), [value, from, to]);
  const marks = useMemo(() => marksOf(rows), [rows]);
  const colours = useColours(rows, path);
  if (error && !value) {
    return <Notice level="trouble">{t('goal.changesFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>;
  }
  if (!value) return <p className="line-hidden">{t('goal.loading')}</p>;
  if (value.binary) return <p className="line-hidden">{t('goal.binary')}</p>;
  return (
    // Code reads from left to right in every language.
    <div className="difference" dir="ltr">
      {rows.map((row, place) => <Line key={place} row={row} pieces={colours?.[place]} spans={marks.get(place)} />)}
      {value.left > 0 && !within && <p className="line-hidden">{t('goal.linesLeft', { count: value.left })}</p>}
    </div>
  );
}

/** What carries the change stands first: the most changed file, tests after the rest. */
const byWeight = (a: File, b: File) => Number(isTestFile(a.path)) - Number(isTestFile(b.path)) || b.added + b.removed - (a.added + a.removed) || (a.path < b.path ? -1 : 1);

export function FileName({ file: { path, added, removed } }: { file: File }) {
  const cut = path.lastIndexOf('/') + 1;
  return (
    <>
      <FileSign path={path} />
      <bdi className="goal-file-name">{path.slice(cut)}</bdi>
      <bdi className="goal-file-folder">{path.slice(0, Math.max(0, cut - 1))}</bdi>
      <Counts added={added} removed={removed} />
    </>
  );
}

const atFirst = 50;

/** The tray of what a goal has changed, as a turn has one in the talk; pressed, a file shows what is different in it. */
export function ChangedFiles({ goal: { id, files, state, changedAt, landed, holds } }: { goal: Goal }) {
  const [most, setMost] = useState(atFirst);
  const [turned, setTurned] = useState<Record<string, boolean>>({});
  if (files.length === 0) return null;
  const sum = (side: 'added' | 'removed') => files.reduce((all, file) => all + file[side], 0);
  // Afterwards its folder belongs to other work: then the core tells what landed, and of one that landed nothing it has nothing to tell.
  const isOver = state === 'dropped' || (state === 'done' && !landed?.what.commits);
  /** What a person has to read of it stands first; of a file whose pieces were all tried it is said how many no test would miss. */
  const looseIn = (path: string) => { const its = holds?.pieces.filter((one) => one.path === path) ?? []; return { all: its.length, loose: its.filter(({ held }) => held === false).length, isKnown: its.length > 0 && its.every(({ held }) => held !== null) }; };
  const inOrder = files.toSorted((a, b) => Number(looseIn(b.path).loose > 0) - Number(looseIn(a.path).loose > 0) || byWeight(a, b));
  const saysOf = (path: string) => { const { all, loose, isKnown } = looseIn(path); return !isKnown ? null : <small>{loose === 0 ? t('goal.holds.allHeld') : t('goal.holds.inFile', { count: loose, all })}</small>; };
  const isOpen = (path: string) => turned[path] ?? false;
  const turn = (path: string, open: boolean) => setTurned((last) => ({ ...last, [path]: open }));
  return (
    <section className="goal-files">
      <h3>{t('goal.filesCount', { count: files.length })} <Counts added={sum('added')} removed={sum('removed')} /></h3>
      {inOrder.slice(0, most).map((file) => (
        isOver ? <div key={file.path} className="goal-file"><FileName file={file} /></div> : (
          <details key={file.path} className="goal-file" open={isOpen(file.path)} onToggle={(event) => turn(file.path, event.currentTarget.open)}>
            <summary><FileName file={file} />{saysOf(file.path)}<ChevronRight className="small" /></summary>
            {isOpen(file.path) && <Difference goalId={id} path={file.path} stamp={`${changedAt} ${file.added} ${file.removed}`} />}
          </details>
        )
      ))}
      {files.length > most && <Button kind="bare" label={t('goal.moreFiles', { count: files.length - most })} onPress={() => setMost(most + 200)} />}
    </section>
  );
}
