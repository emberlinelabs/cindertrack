import { ArrowDown, ArrowUp } from 'lucide-react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useDeferredValue, useMemo, useRef, useState } from 'react';
import { useInText, useReckonedAnew } from '../parts/in-text.ts';
import { t, withMore } from '../words/words.ts';
import { asText, exact, isFields, language } from './values.ts';
import '../parts/goes-on.css';
import './table.css';

export interface Column {
  key: string;
  label: string;
}
interface Known extends Column {
  isNumber: boolean;
  /** How many letters it needs, so that a table of which only a part is drawn keeps its columns where they are. */
  letters: number;
}
type Order = { column: number; down: boolean } | null;

const most = 100;
const widest = 40;

const cellOf = (row: unknown, key: string, at: number): unknown => (Array.isArray(row) ? row[at] : isFields(row) ? row[key] : at === 0 ? row : undefined);
const worded = (value: unknown) => (typeof value === 'number' ? exact(value) : asText(value));
const plain = (text: string) => text.normalize('NFD').replaceAll(/\p{M}/gu, '').replaceAll('đ', 'd').replaceAll('Đ', 'D').toLowerCase();

/** The columns that were asked for, or all that the rows have. */
export function columnsIn(rows: unknown[], given: Column[] | undefined): Known[] {
  const first = rows.find((row) => row !== null && row !== undefined);
  const columns =
    given ??
    (Array.isArray(first)
      ? first.map((_, index) => ({ key: String(index), label: String(index + 1) }))
      : isFields(first)
        ? [...new Set(rows.slice(0, most).flatMap((row) => (isFields(row) ? Object.keys(row) : [])))].map((key) => ({ key, label: key }))
        : [{ key: '', label: t('surface.row') }]);
  return columns.map((column, at) => {
    let isNumber = false;
    let isOther = false;
    let letters = column.label.length + 3;
    for (const row of rows) {
      const cell = cellOf(row, column.key, at);
      if (typeof cell === 'number') isNumber = true;
      else if (cell !== null && cell !== undefined && cell !== '') isOther = true;
      letters = Math.max(letters, typeof cell === 'number' ? 12 : asText(cell).length);
    }
    return { ...column, isNumber: isNumber && !isOther, letters: Math.min(widest, letters) };
  });
}

/** The rows that hold every word, in any column, with or without the marks over their letters; then in order. */
export function arranged(rows: unknown[], columns: Known[], wanted: string, order: Order): unknown[] {
  const words = plain(wanted).split(/\s+/).filter(Boolean);
  const fit = words.length === 0 ? rows : rows.filter((row) => {
    const text = columns.map(({ key }, at) => { const cell = cellOf(row, key, at); return plain(typeof cell === 'number' ? `${cell} ${exact(cell)}` : asText(cell)); }).join('\n');
    return words.every((word) => text.includes(word));
  });
  if (!order || !columns[order.column]) return fit;
  const { key } = columns[order.column]!;
  const { compare } = new Intl.Collator(language(), { numeric: true, sensitivity: 'base' });
  const isEmpty = (cell: unknown) => cell === null || cell === undefined || cell === '';
  return fit.map((row) => ({ row, cell: cellOf(row, key, order.column) })).sort(({ cell: a }, { cell: b }) => {
    // What has no value stands at the end, whichever way it goes.
    if (isEmpty(a) || isEmpty(b)) return Number(isEmpty(a)) - Number(isEmpty(b));
    const by = typeof a === 'number' && typeof b === 'number' ? a - b : compare(asText(a), asText(b));
    return order.down ? -by : by;
  }).map(({ row }) => row);
}

/** Rows to be read, sorted by a press on a head and searched. Of many only those in sight are in the page. */
export function Table({ id, rows: given, columns: wantedColumns, label, hasFilter = false }: { id: string; rows: unknown; columns?: Column[] | undefined; label: string; hasFilter?: boolean }) {
  const rows = useMemo(() => (Array.isArray(given) ? given : isFields(given) ? Object.entries(given) : []), [given]);
  const columnKey = JSON.stringify(wantedColumns);
  const columns = useMemo(() => columnsIn(rows, wantedColumns), [rows, columnKey]);
  const [wanted, setWanted] = useState('');
  const [order, setOrder] = useState<Order>(null);
  const looked = useDeferredValue(wanted);
  const shown = useMemo(() => arranged(rows, columns, looked, order), [rows, columns, looked, order]);
  const box = useRef<HTMLDivElement>(null);
  const isLong = rows.length > most;
  const inText = useInText();
  const virtual = useVirtualizer({ count: isLong ? shown.length : 0, getScrollElement: () => box.current, estimateSize: () => inText(32),overscan: 12 });
  useReckonedAnew(virtual, inText);
  const items = virtual.getVirtualItems();
  // Before the box is measured nothing is in sight, and the room of all rows makes it as high as it will be.
  const [before, after] = !isLong ? [0, 0] : items.length > 0 ? [items[0]!.start, virtual.getTotalSize() - items.at(-1)!.end] : [0, virtual.getTotalSize()];

  if (rows.length === 0) return <p className="surface-none">{label ? withMore(label, t('surface.noRows')) : t('surface.noRows')}</p>;
  const press = (column: number) => setOrder((now) => (now?.column !== column ? { column, down: false } : now.down ? null : { column, down: true }));
  const line = (row: unknown, index: number) => (
    <tr key={index} aria-rowindex={isLong ? index + 2 : undefined}>
      {columns.map((column, at) => {
        const text = worded(cellOf(row, column.key, at));
        return <td key={column.key} data-number={column.isNumber || undefined} title={isLong && text.length > column.letters - 2 ? text : undefined}><bdi dir={column.isNumber ? 'ltr' : undefined}>{text}</bdi></td>;
      })}
    </tr>
  );
  return (
    <div className="surface-table">
      {(hasFilter || isLong) && (
        <header>
          <input type="search" value={wanted} aria-label={t('surface.filter')} aria-controls={id} placeholder={t('surface.filterIn', { count: rows.length })} autoComplete="off" spellCheck={false} onChange={({ target }) => setWanted(target.value)} />
          <span role="status">{shown.length < rows.length ? t('surface.someRows', { shown: shown.length, count: rows.length }) : t('surface.rows', { count: rows.length })}</span>
        </header>
      )}
      <div className="sideways goes-on" ref={box} data-long={isLong || undefined} tabIndex={0} role="region" aria-label={label || t('chat.table')}>
        <table id={id} aria-rowcount={isLong ? shown.length + 1 : undefined} data-long={isLong || undefined}>
          {label && <caption>{label}</caption>}
          {isLong && <colgroup>{columns.map(({ key, letters }) => <col key={key} style={{ width: `calc(${letters}ch + var(--space-20))` }} />)}</colgroup>}
          <thead>
            <tr aria-rowindex={isLong ? 1 : undefined}>
              {columns.map((column, at) => {
                const its = order?.column === at ? order : null;
                return (
                  <th key={column.key} scope="col" data-number={column.isNumber || undefined} aria-sort={its ? (its.down ? 'descending' : 'ascending') : undefined}>
                    <button type="button" aria-description={t('surface.sortBy', { column: column.label })} onClick={() => press(at)}>
                      <bdi>{column.label}</bdi>
                      {its ? its.down ? <ArrowDown aria-hidden className="small" /> : <ArrowUp aria-hidden className="small" /> : <span className="small" />}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {before > 0 && <tr aria-hidden style={{ height: before }}><td colSpan={columns.length} /></tr>}
            {isLong ? items.map(({ index }) => line(shown[index], index)) : shown.map(line)}
            {after > 0 && <tr aria-hidden style={{ height: after }}><td colSpan={columns.length} /></tr>}
          </tbody>
        </table>
      </div>
      {shown.length === 0 && <p className="surface-none">{t('surface.noneFit')}</p>}
    </div>
  );
}
