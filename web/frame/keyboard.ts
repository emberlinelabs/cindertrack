/**
 * On an iPhone the keyboard lies over the page and the page is pushed up under it. So the root says how high the keyboard is, and what stands at
 * the lower edge keeps clear of it (`--keyboard`).
 */
export function watchKeyboard(): () => void {
  const seen = window.visualViewport;
  if (!seen) return () => {};
  const measure = () => {
    // Zoomed in by two fingers it is smaller too, and there is no keyboard.
    // Not `innerHeight`: on iOS the keyboard makes it smaller too.
    const height = seen.scale > 1.01 ? 0 : Math.max(0, Math.round(document.documentElement.clientHeight - seen.height));
    // The bar of a browser that comes and goes is no keyboard.
    const isOpen = height > 120;
    document.documentElement.style.setProperty('--keyboard', isOpen ? `${height}px` : '0px');
    const wasOpen = document.documentElement.hasAttribute('data-keyboard');
    document.documentElement.toggleAttribute('data-keyboard', isOpen);
    // The browser looked for the field while the page was still as high as the screen.
    if (isOpen && !wasOpen) document.activeElement?.scrollIntoView({ block: 'nearest' });
    if (isOpen && scrollY > 0) scrollTo(0, 0);
  };
  const ends = new AbortController();
  const { signal } = ends;
  seen.addEventListener('resize', measure, { signal });
  seen.addEventListener('scroll', measure, { signal });
  // iOS does not always say that it has gone.
  document.addEventListener('focusout', () => requestAnimationFrame(measure), { signal });
  return () => ends.abort();
}
