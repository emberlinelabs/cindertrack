import { useMemo, useState } from 'react';
import { ChevronsUpDown } from 'lucide-react';
import { t } from '../words/words.ts';
import type { CodePiece } from '../parts/code-pieces.ts';
import { Pieces } from '../parts/code.tsx';
import { useColours } from './code.tsx';
import { languageOf } from './links.ts';
import { readDiff, type DiffLine } from './diff.ts';
import { useFoundHere } from './use-find.ts';
import './diff-view.css';

const most = 120;

/** What changed in one file, in the colours of its language. A long one shows its beginning and the rest when asked for. */
export function DiffView({ path, diff }: { path: string; diff: string }) {
  const [isPressed, setWhole] = useState(false);
  const isWhole = useFoundHere() || isPressed;
  // Its first line says where it stands: what is over it needs no word.
  const rows = useMemo(() => readDiff(diff).filter((row, index) => index > 0 || row.kind !== 'skip'), [diff]);
  const seen = isWhole ? rows : rows.slice(0, most);
  const lines = seen.filter((row): row is DiffLine => row.kind !== 'skip');
  const language = languageOf(path);
  // Before and after are read each for itself: a comment that was opened in one of them is not open in the other.
  const before = useColours(lines.filter(({ kind }) => kind !== 'plus').map(({ text }) => text).join('\n'), language);
  const after = useColours(lines.filter(({ kind }) => kind !== 'minus').map(({ text }) => text).join('\n'), language);
  let [old, now] = [0, 0];
  return (
    <div className="diff-view" dir="ltr">
      {seen.map((row, index) => {
        if (row.kind === 'skip') return <p key={index} className="skip"><ChevronsUpDown aria-hidden className="small" />{t('act.skipped', { count: row.count })}</p>;
        const pieces = row.kind === 'minus' ? before[old++] : after[now++];
        if (row.kind === 'same') old++;
        return (
          <div key={index} className="ln" data-kind={row.kind}>
            <i aria-hidden>{row.at}</i>
            <u aria-hidden={row.kind === 'same'}>{row.kind === 'plus' ? '+' : row.kind === 'minus' ? '−' : ''}</u>
            <code><Marked pieces={pieces ?? [{ text: row.text }]} changed={row.changed} /></code>
          </div>
        );
      })}
      {rows.length > seen.length && <button type="button" className="rest" onClick={() => setWhole(true)}>{t('act.showAll', { count: rows.length })}</button>}
    </div>
  );
}

/** A line with its changed letters marked. */
function Marked({ pieces, changed }: { pieces: CodePiece[]; changed: [from: number, to: number] | undefined }) {
  if (!changed) return <Pieces pieces={pieces} />;
  const cut = (from: number, to: number) => {
    let at = 0;
    return pieces.flatMap(({ text, kind }): CodePiece[] => {
      const start = at;
      at += text.length;
      const part = text.slice(Math.max(0, from - start), Math.max(0, to - start));
      return part ? [{ text: part, ...(kind && { kind }) }] : [];
    });
  };
  return <><Pieces pieces={cut(0, changed[0])} /><mark><Pieces pieces={cut(...changed)} /></mark><Pieces pieces={cut(changed[1], Infinity)} /></>;
}
