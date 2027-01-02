import { ChevronLeft, ChevronRight } from 'lucide-react';
import { number } from '../words/words.ts';
import { Button } from './button.tsx';
import './pagination.css';

/** The numbers that are shown: always seven places once there are more, so that nothing jumps from page to page. Null is a gap. */
export function placesOf(page: number, count: number): (number | null)[] {
  if (count <= 7) return Array.from({ length: count }, (_, at) => at + 1);
  if (page <= 4) return [1, 2, 3, 4, 5, null, count];
  if (page >= count - 3) return [1, null, count - 4, count - 3, count - 2, count - 1, count];
  return [1, null, page - 1, page, page + 1, null, count];
}

/** Pages of a long table. `range`: which rows one sees, in words; `before`, `after`: the names of the two arrows. */
export function Pagination({ name, page, count, range, before, after, onPage }: { name: string; page: number; count: number; range: string; before: string; after: string; onPage: (page: number) => void }) {
  return (
    <nav className="pagination" aria-label={name}>
      <span role="status">{range}</span>
      <Button icon={ChevronLeft} hint={before} off={page <= 1} onPress={() => onPage(page - 1)} />
      <ol>
        {placesOf(page, count).map((one, at) => <li key={at}>{one === null ? '…' : <button type="button" aria-current={one === page ? 'page' : undefined} onClick={() => onPage(one)}>{number(one)}</button>}</li>)}
      </ol>
      <Button icon={ChevronRight} hint={after} off={page >= count} onPress={() => onPage(page + 1)} />
    </nav>
  );
}
