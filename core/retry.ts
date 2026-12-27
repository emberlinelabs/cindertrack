import type { Clock } from './chats/clock.ts';
import { Refusal } from './refusal.ts';

/** So long at most until it is looked whether there is room on the disk again. */
const mostPause = 10_000;

/** 13 is SQLITE_FULL. Git and other programs only say it in words. */
export function isDiskFull(error: unknown): boolean {
  const { errcode, code, message } = (error ?? {}) as { errcode?: number; code?: string; message?: string };
  return errcode === 13 || code === 'ENOSPC' || code === 'EDQUOT' || /no space left on device|disk is full/i.test(message ?? '');
}
/** Busy, locked, read only, not to be read or written, not to be opened: what else the disk, or another program at the file, is to blame for. */
const ofDisk = { sqlite: new Set([5, 6, 8, 10, 14]), system: new Set(['EIO', 'EROFS', 'EMFILE', 'ENFILE']) };
/** The disk is the cause, so that the same may be done in a while. Anything else fails for what is to be written. */
export function isDiskToBlame(error: unknown): boolean {
  const { errcode = 0, code = '' } = (error ?? {}) as { errcode?: number; code?: string };
  return isDiskFull(error) || ofDisk.sqlite.has(errcode & 0xff) || ofDisk.system.has(code);
}
/** It could not be written down, which may be better in a moment; everything else would only fail again. */
export const isUnwritten = (error: unknown): boolean => isDiskFull(error) || (error as { code?: string } | null)?.code === 'ERR_SQLITE_ERROR';

/** What an act that failed is told as, when it is worth more than "could not do this". */
export const refusalFor = (error: unknown): Refusal | null =>
  isDiskFull(error) ? new Refusal(507, 'disk-full', 'The disk of this computer is full, so nothing was changed. Make room on it and try again.') : null;

/** `isOver`: the core closes, and what is not done by then is for the next one. */
export type Retry = ReturnType<typeof retryOn>;
export function retryOn({ clock, isOver }: { clock: Clock; isOver(): boolean }) {
  /**
   * Does this, and again until it can be done, for what nothing else would ever begin anew. The first time at once, still within a transaction
   * that is open. `failed` hears of each try and may say no to another one. Says whether it was done.
   */
  return async function retry(inWords: string, work: () => unknown, failed: (error: unknown, tries: number) => boolean = () => true): Promise<boolean> {
    for (let tries = 0; ; tries++) {
      try {
        await work();
        return true;
      } catch (error) {
        if (isOver() || !failed(error, tries)) return false;
        if (tries === 0) console.error(`${inWords} It is tried until it can be done:`, error);
      }
      await new Promise<void>((resolve) => void clock.at(clock.now() + Math.min(1_000 * 2 ** tries, mostPause), resolve));
      if (isOver()) return false;
    }
  };
}
