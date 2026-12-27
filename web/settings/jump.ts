/** The row a word stands in, so that whoever looked for it finds it on the page. */
const rowOf = '.leaf-line, .leaf-switch, .skill, .provider, .level, .leaf-text, .layouts > label, .fold, .leaf-part';

function rowWith(page: Element, text: string): HTMLElement | null {
  const words = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  while (words.nextNode()) if (words.currentNode.nodeValue?.trim() === text) return words.currentNode.parentElement!.closest<HTMLElement>(rowOf);
  return null;
}

/**
 * Goes to the row with this text within `page`, the area that scrolls, and marks it, until a hand does something else. What a page shows comes from the core, so it
 * may take a moment to be there. Gives back what ends the waiting.
 */
export function jumpTo(page: HTMLElement, text: string): () => void {
  const tries = new MutationObserver(() => void go());
  function go(): boolean {
    const row = rowWith(page, text);
    if (!row) return false;
    tries.disconnect();
    for (const marked of page.querySelectorAll('[data-found]')) marked.removeAttribute('data-found');
    row.setAttribute('data-found', '');
    // Only its own area is moved: `scrollIntoView` would also move what a person cannot move back.
    page.scrollTop += row.getBoundingClientRect().top - page.getBoundingClientRect().top - page.clientHeight / 3;
    row.querySelector<HTMLElement>('input:not([hidden]), button, a[href], textarea')?.focus({ preventScroll: true });
    const unmark = () => {
      row.removeAttribute('data-found');
      for (const kind of ['pointerdown', 'keydown'] as const) document.removeEventListener(kind, unmark, true);
    };
    for (const kind of ['pointerdown', 'keydown'] as const) document.addEventListener(kind, unmark, true);
    return true;
  }
  if (!go()) tries.observe(page, { childList: true, subtree: true });
  return () => tries.disconnect();
}
