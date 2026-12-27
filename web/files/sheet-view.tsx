import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Nothing } from '../panels/head.tsx';
import { useInText, useReckonedAnew } from '../parts/in-text.ts';
import { facts, t } from '../words/words.ts';
import type { FilesDesk, Tab } from './desk.ts';
import { rowsOf, separatorOf, type Rows } from './sheet.ts';
import { useWhole } from './whole.ts';
import './sheet-view.css';

const mostColumns = 200;
/** So many rows say how wide a column has to be. */
const measured = 200;
const narrowest = 4;

/** A CSV or TSV as a table, the first row its heads. Only the rows one sees are in the page. */
export function SheetView({ desk, tab }: { desk: FilesDesk; tab: Tab }) {
  const { text, isCut, error } = useWhole(desk, tab);
  const [rows, setRows] = useState<{ of: string; rows: Rows } | null>(null);
  const [unread, setUnread] = useState<string | null>(null);
  useEffect(() => {
    if (text === null) return;
    const over = new AbortController();
    setUnread(null);
    rowsOf(text, separatorOf(text, tab.path), undefined, over.signal).then((found) => setRows({ of: text, rows: found }), (why: Error) => void (over.signal.aborted || setUnread(why.message)));
    return () => over.abort();
  }, [text, tab.path]);
  if (error ?? unread) return <Nothing name={t('file.cannotShow')}>{error ?? unread}</Nothing>;
  if (text === null || rows?.of !== text) return <p className="sheet-wait" aria-busy>{t('file.reading')}</p>;
  return <Sheet rows={rows.rows} name={tab.path} foot={(columns) => <span>{facts(t('file.rows', { count: rows.rows.count - 1 }), t('file.columns', { count: columns }), columns > mostColumns && t('file.columnsLeft', { count: columns - mostColumns }), isCut && t('file.firstPart'))}</span>} />;
}

/** Rows under each other, the first their heads. `widest`: so many letters of a cell are seen at most. */
export function Sheet({ rows, name, widest = 40, foot }: { rows: Rows; name: string; widest?: number; foot: ReactNode | ((columns: number) => ReactNode) }) {
  const box = useRef<HTMLDivElement>(null);
  const { heads, widths, count } = useMemo(() => {
    const some = Array.from({ length: Math.min(rows.count, measured) }, (_, at) => rows.cells(at));
    const count = some.reduce((most, row) => Math.max(most, row.length), 0);
    const widths = Array.from({ length: Math.min(count, mostColumns) }, (_, at) => some.reduce((wide, row) => Math.max(wide, Math.min(widest, row[at]?.length ?? 0)), narrowest));
    return { heads: some[0] ?? [], widths, count };
  }, [rows, widest]);
  const inText = useInText();
  const virtual = useVirtualizer({ count: Math.max(0, rows.count - 1), getScrollElement: () => box.current, estimateSize: () => inText(28),overscan: 12 });
  useReckonedAnew(virtual, inText);
  const cellsOf = (cells: string[], role: 'cell' | 'columnheader') => widths.map((_, at) => <span key={at} role={role} title={cells[at]}><bdi>{cells[at]}</bdi></span>);
  if (rows.count === 0) return <Nothing name={t('change.emptyFile')} />;
  return (
    <>
      <div className="sheet" ref={box} role="table" aria-label={name} aria-rowcount={rows.count} aria-colcount={count} tabIndex={0} dir="ltr">
        <div
          className="sheet-rows"
          ref={(element) => {
            element?.style.setProperty('--columns', `${String(rows.count).length + 2}ch ${widths.map((wide) => `${wide + 3}ch`).join(' ')}`);
            element?.style.setProperty('height', `${virtual.getTotalSize() + inText(28)}px`);
          }}
        >
          <div className="sheet-row sheet-heads" role="row" aria-rowindex={1}><span aria-hidden="true" />{cellsOf(heads, 'columnheader')}</div>
          {virtual.getVirtualItems().map(({ index, start }) => (
            <div className="sheet-row" role="row" key={index} aria-rowindex={index + 2} ref={(element) => { if (element) element.style.translate = `0 ${start + inText(28)}px`; }}>
              <span aria-hidden="true">{index + 1}</span>{cellsOf(rows.cells(index + 1), 'cell')}
            </div>
          ))}
        </div>
      </div>
      <footer className="file-parts">
        {typeof foot === 'function' ? foot(count) : foot}
      </footer>
    </>
  );
}
