import { withMore } from '../words/words.ts';

/** The row a word stands in, so that whoever looked for it finds it on the page. */
export const rowOf = '.leaf-line, .leaf-switch, .desk-switch, .field[data-look="row"], .lines, .row, tr, .way, .skill, .provider, .level, .leaf-text, .leaf-acts, .layouts > label, .fold, .leaf-part, section:has(> header h2)';
/** What only shows how something looks, such as the sample of a style, holds the same words as the real thing. */
const forShow = '[inert], [aria-hidden="true"]';

function rowWith(page: Element, text: string): HTMLElement | null {
  const words = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  // A part that stands there once for each agent says first whose it is.
  const ofOne = withMore('', text);
  while (words.nextNode()) {
    const its = words.currentNode.nodeValue!.trim();
    if (its !== text && !its.endsWith(ofOne)) continue;
    const at = words.currentNode.parentElement!;
    // The same words may stand over the rows too, as the name of a tab.
    const row = at.closest(forShow) ? null : at.closest<HTMLElement>(rowOf);
    if (row) return row;
  }
  return null;
}

/**
 * Goes to the row with this text within `page`, the area that scrolls, and marks it, until a hand does something else. What a page shows comes from the core, so it
 * may take a moment to be there. Gives back what ends the waiting, the mark and all that goes with it.
 */
export function jumpTo(page: HTMLElement, text: string): () => void {
  let end = () => tries.disconnect();
  const tries = new MutationObserver(() => void go());
  function go(): boolean {
    const row = rowWith(page, text);
    if (!row) return false;
    tries.disconnect();
    row.setAttribute('data-found', '');
    let at = 0;
    const show = () => {
      if (!row.isConnected) return grows.disconnect();
      // Only its own area is moved: `scrollIntoView` would also move what a person cannot move back.
      page.scrollTop += row.getBoundingClientRect().top - page.getBoundingClientRect().top - page.clientHeight / 3;
      at = page.scrollTop;
    };
    // Parts over it may come later than the row, and would push it out of sight.
    const grows = new ResizeObserver(show);
    show();
    grows.observe(page.firstElementChild!);
    // Somebody else has scrolled, by whatever means: then it stays where they went. A finger's breadth is none, for a browser rounds.
    const scrolled = () => { if (Math.abs(page.scrollTop - at) > 2) grows.disconnect(); };
    page.addEventListener('scroll', scrolled, { passive: true });
    // Not its way back to the default, which stands before the control: the next Enter would press it.
    [...row.querySelectorAll<HTMLElement>('input:not([hidden]), button, a[href], textarea')].find((one) => !one.closest('.leaf-back, .source'))?.focus({ preventScroll: true });
    end = () => {
      grows.disconnect();
      row.removeAttribute('data-found');
      page.removeEventListener('scroll', scrolled);
      for (const kind of ['pointerdown', 'keydown'] as const) document.removeEventListener(kind, end, true);
    };
    for (const kind of ['pointerdown', 'keydown'] as const) document.addEventListener(kind, end, true);
    return true;
  }
  if (!go()) tries.observe(page, { childList: true, subtree: true });
  return () => end();
}
