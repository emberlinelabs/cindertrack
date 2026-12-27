/** How the browsers and Vite say that the line lost a file. Anything else is a mistake in the file, and to ask again would not help. */
const isLost = (error: unknown): boolean => /dynamically imported module|importing a module script|preload CSS/i.test(String((error as Error | null)?.message));
/** Somebody could look now whether the file is gone for good, because there is a newer page. */
export const lostFile = 'cindertrack-lost-file';

/** The core answers, and the file does not come: it is of a page that is gone, or this browser keeps the failure. Only the page loaded anew has it. */
export class LostForGood extends Error {}
const mostInVain = 3;

/**
 * What is loaded only when it is wanted, asked for until it is there: over a bad line it comes later, but it comes. `mayEnd`: whoever waits can say
 * that it does not, once it was asked for in vain so often while the core could be reached.
 */
export async function untilThere<T>(load: () => Promise<T>, mayEnd = false): Promise<T> {
  let inVain = 0;
  for (let wait = 500; ; wait = Math.min(2 * wait, 8000)) {
    try {
      return await load();
    } catch (error) {
      if (!isLost(error)) throw error;
      dispatchEvent(new Event(lostFile));
      if (mayEnd && (await fetch('/', { cache: 'no-store' }).then(({ ok }) => ok, () => false)) && ++inVain > mostInVain) throw new LostForGood();
      await new Promise((next) => setTimeout(next, wait));
    }
  }
}
