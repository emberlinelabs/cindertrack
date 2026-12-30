/** Brings the open one of a row of tabs into its middle. Only the row is moved: `scrollIntoView` would also move the page. */
export function showOpen(row: HTMLElement): void {
  const one = row.querySelector('[aria-current]');
  if (!one) return;
  const [all, its] = [row, one].map((part) => part.getBoundingClientRect()) as [DOMRect, DOMRect];
  row.scrollLeft += its.left + its.width / 2 - all.left - all.width / 2;
}
