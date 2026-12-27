import { ArrowDown, ArrowUp } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { Sum } from '../../protocol/stats.ts';
import { Button } from '../parts/button.tsx';
import { t, upperFirst } from '../words/words.ts';
import { textOf, valueOf } from './board/measures.ts';
import { moneyOf, partOf } from './numbers.ts';

type Used = Pick<Sum, 'share' | 'byKey' | 'time' | 'price' | 'turns' | 'input' | 'cacheRead' | 'cacheWritten' | 'output'>;
export interface UsedRow { key: string; name: ReactNode; under?: ReactNode; href?: string; sum: Used }

const atFirst = 10;
const columns = ['share', 'time', 'price', 'tokens', 'turns'] as const;
type Column = (typeof columns)[number];
const valueIn = (column: Column, sum: Used) => (column === 'share' ? sum.share : valueOf(column, sum));

/** Its share of the plan, and under that the money a key paid. */
function Share({ sum: { share, byKey } }: { sum: Used }) {
  const paid = byKey && (byKey.price === null ? t('stats.noPriceShort') : moneyOf(byKey.price));
  return <>{share === null ? !paid && '–' : partOf(share)}{paid && <small>{paid}</small>}</>;
}

/**
 * What was used, a line for each. A press on the head of a column puts the most of it first, a second one the least. The bar under a name is as long as the number the table is
 * sorted by and says nothing the number does not. Where the room is small the columns stand under the name, and their heads over the table.
 * `inOrder`: the rows come in an order of their own, such as that of the turns.
 */
export function UsedTable({ name, rows, most = atFirst, inOrder = false, without = [] }: { name: string; rows: UsedRow[]; most?: number; inOrder?: boolean; without?: Column[] }) {
  const [isAll, setAll] = useState(false);
  const isPlan = rows.some(({ sum }) => sum.share !== null || sum.byKey !== null);
  // What nobody knows of any of them is no column.
  const shownColumns = columns.filter((one) => (one !== 'share' || isPlan) && !without.includes(one) && rows.some(({ sum }) => valueIn(one, sum) != null));
  const [chosen, setChosen] = useState<{ by: Column; isLeast: boolean } | null>(null);
  const by = chosen?.by ?? (inOrder ? (isPlan ? 'share' : 'time') : null);
  const barBy = by ?? (isPlan ? 'share' : 'tokens');
  const sorted = chosen === null ? rows : rows.toSorted((a, b) => {
    const [one, other] = [a, b].map(({ sum }) => valueIn(chosen.by, sum));
    // What nobody knows stands last, whichever way.
    if (one == null || other == null) return Number(one == null) - Number(other == null);
    return chosen.isLeast ? one - other : other - one;
  });
  const longest = Math.max(...rows.map(({ sum }) => valueIn(barBy, sum) ?? 0));
  const shown = isAll ? sorted : sorted.slice(0, most);
  const press = (column: Column) => setChosen(chosen?.by !== column ? { by: column, isLeast: false } : chosen.isLeast ? (inOrder ? null : { by: column, isLeast: false }) : { by: column, isLeast: true });
  return (
    <div className="used-table">
      <table role="table">
        <caption>{name}</caption>
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" scope="col"><span>{name}</span></th>
            {shownColumns.map((column) => (
              <th key={column} role="columnheader" scope="col" data-by={barBy === column || undefined} aria-sort={chosen?.by === column ? (chosen.isLeast ? 'ascending' : 'descending') : undefined}>
                <button type="button" onClick={() => press(column)}>{column === 'share' ? upperFirst(t('stats.ofWeek')) : t(`stats.figures.${column}`)}{chosen?.by === column && (chosen.isLeast ? <ArrowUp className="small" /> : <ArrowDown className="small" />)}</button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {shown.map(({ key, name: label, under, href, sum }) => {
            const part = longest > 0 ? ((valueIn(barBy, sum) ?? 0) / longest) * 100 : 0;
            return (
              <tr key={key} role="row">
                <th role="rowheader" scope="row">
                  {href !== undefined ? <a href={href}><bdi>{label}</bdi></a> : <bdi>{label}</bdi>}
                  {under && <small>{under}</small>}
                  {part > 0 && <svg aria-hidden="true"><rect width={`${part.toFixed(1)}%`} height="100%" /></svg>}
                </th>
                {shownColumns.map((column) => <td key={column} role="cell" data-name={column === 'share' ? undefined : t(`stats.figures.${column}`)} data-by={column === barBy || undefined}>{column === 'share' ? <Share sum={sum} /> : textOf(column, valueIn(column, sum))}</td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length > most && !isAll && <Button kind="bare" label={t('stats.more', { count: rows.length - most })} onPress={() => setAll(true)} />}
    </div>
  );
}
