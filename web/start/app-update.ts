import { useCallback, useEffect, useState } from 'react';
import { desktop, type AppUpdate, type Desktop } from '../frame/desktop.ts';

const looksEvery = 1000;
export type AppWish = Parameters<NonNullable<Desktop['update']>>[0];
export interface OfApp { now: AppUpdate; ask: (wish?: AppWish) => Promise<void> }

/** The desktop app brings its own newer version. Null in a browser, and in an app that cannot. `atRest`: how often it is asked while nothing comes, for whoever asks as long as the app is open. */
export function useAppUpdate(atRest = looksEvery): OfApp | null {
  const [now, setNow] = useState<AppUpdate | null>(null);
  // Asked without a wish it refuses only the page of a CinderTrack elsewhere, whose version is not ours.
  const ask = useCallback<OfApp['ask']>(async (wish) => {
    const its = desktop?.update?.(wish);
    setNow((await (wish ? its : its?.catch(() => null))) ?? null);
  }, []);
  const pace = now?.next?.step === 'fetching' ? looksEvery : atRest;
  useEffect(() => {
    if (!desktop?.update) return;
    void ask();
    const timer = setInterval(() => void ask(), pace);
    return () => clearInterval(timer);
  }, [ask, pace]);
  return now && { now, ask };
}
