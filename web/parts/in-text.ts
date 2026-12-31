import { useCallback, useEffect, useLayoutEffect, useState } from 'react';

export const factorNow = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('font-size')) / 16 || 1;

/** So many px as they are with the size of text a person chose, here or in the browser: for lists that reckon their rows in code, where the looks say `rem`. */
export function useInText(): (px: number) => number {
  const [factor, setFactor] = useState(factorNow);
  useEffect(() => {
    const watch = new MutationObserver(() => setFactor(factorNow()));
    watch.observe(document.documentElement, { attributeFilter: ['data-size'] });
    return () => watch.disconnect();
  }, []);
  return useCallback((px) => px * factor, [factor]);
}

/** A list whose rows have no keys of their own (`getItemKey`) keeps what it once reckoned for them, until it is told. */
export function useReckonedAnew(rows: { measure(how: { keepMeasured: boolean }): void }, inText: (px: number) => number): void {
  useLayoutEffect(() => rows.measure({ keepMeasured: true }), [rows, inText]);
}
