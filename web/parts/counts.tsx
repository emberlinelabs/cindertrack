import { number } from '../words/words.ts';
import './counts.css';

/** Lines added and gone; a side without any is left out. */
export function Counts({ added, removed }: { added: number; removed: number }) {
  return (
    <bdi className="counts" dir="ltr">
      {added > 0 && <span data-plus>+{number(added)}</span>} {removed > 0 && <span data-minus>−{number(removed)}</span>}
    </bdi>
  );
}
