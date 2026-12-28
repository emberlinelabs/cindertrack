import { placesOf } from '../../protocol/plain.ts';

const blocks = 'p, li, td, th, h2, h3, h4, dd, dt, button, summary, .ln, pre, [role="blockquote"], [data-row]';

/** Where these words stand in what is drawn of a row, across bold words and links, but not from one paragraph into the next. */
export function rangesIn(row: Element, words: string): Range[] {
  const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT, (node) => (node.parentElement!.closest('.sr-only, [aria-hidden="true"]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
  const pieces: { node: Text; from: number }[] = [];
  let text = '';
  let last: Element | null = null;
  while (walk.nextNode()) {
    const node = walk.currentNode as Text;
    const block = node.parentElement!.closest(blocks);
    // A sign no word holds.
    if (last && block !== last) text += '\0';
    last = block;
    pieces.push({ node, from: text.length });
    text += node.data;
  }
  const spot = (place: number, isEnd: boolean) => {
    const piece = pieces.findLast(({ from }) => (isEnd ? from < place : from <= place))!;
    return [piece.node, Math.min(place - piece.from, piece.node.length)] as const;
  };
  return placesOf(words, text).map(([from, to]) => {
    const range = document.createRange();
    range.setStart(...spot(from, false));
    range.setEnd(...spot(to, true));
    return range;
  });
}

/** Marks are colours over the page (CSS Custom Highlight): nothing in it changes, so nothing is drawn again. An older browser goes from hit to hit without them. */
export function paint(all: Range[], now: Range | null): void {
  if (!('highlights' in CSS)) return;
  CSS.highlights.set('found', new Highlight(...all));
  CSS.highlights.set('found-now', new Highlight(...(now ? [now] : [])));
}
export function wipe(): void {
  if (!('highlights' in CSS)) return;
  CSS.highlights.delete('found');
  CSS.highlights.delete('found-now');
}

/** Scrolls so that this place can be seen: first in what scrolls inside its row, then in the page. */
export function bring(range: Range, page: HTMLElement): void {
  const inside = (box: Element) => {
    const [at, frame] = [range.getBoundingClientRect(), box.getBoundingClientRect()];
    return { at, frame, isSeen: at.top >= frame.top && at.bottom <= frame.bottom && at.left >= frame.left && at.right <= frame.right };
  };
  const inner = range.startContainer.parentElement!.closest('.lines, pre, dd');
  if (inner && page.contains(inner)) {
    const { at, frame, isSeen } = inside(inner);
    if (!isSeen) {
      inner.scrollTop += at.top - frame.top - inner.clientHeight / 3;
      inner.scrollLeft += at.left - frame.left - inner.clientWidth / 3;
    }
  }
  const { at, frame } = inside(page);
  // What was asked stands over the first lines, and the field to search in over the corner.
  if (at.top < frame.top + 120 || at.bottom > frame.bottom - 60) page.scrollTop += at.top - frame.top - page.clientHeight / 3;
}
