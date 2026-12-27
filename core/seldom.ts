/** Tells at once, and what comes within `everyMs` after that once more at its end. */
export function seldom(act: () => void, everyMs: number): { tell(): void; close(): void } {
  let timer: NodeJS.Timeout | undefined;
  let isDue = false;
  let isClosed = false;
  function tell(): void {
    if (isClosed) return;
    if (timer) return void (isDue = true);
    act();
    timer = setTimeout(() => {
      timer = undefined;
      if (!isDue) return;
      isDue = false;
      tell();
    }, everyMs).unref();
  }
  return {
    tell,
    close(): void {
      isClosed = true;
      clearTimeout(timer);
    },
  };
}
