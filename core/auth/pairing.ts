import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const signs = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const minute = 60_000;
const mostTries = 8;

interface Code<For> {
  what: For;
  secret: string;
  until: number;
  tries: number;
  /** The device it was made on, null for the computer itself. */
  madeBy: string | null;
  /** For a way on which others listen: it stands only in the picture that is scanned, and is never sent. The code alone opens nothing then. */
  shared: string | null;
}

export type Pairing<For = null> = ReturnType<typeof createPairing<For>>;

/**
 * Codes that let a device in. The first half of a code names it and the second proves it: so a wrong try counts against that one code, and a
 * stranger who types anything else locks nobody out.
 */
export function createPairing<For = null>({ minutes = 5, made }: { minutes?: number; /** Hears the first half of each code, for who has to know where it leads. */ made?(name: string, until: number): void } = {}) {
  // In memory only: a code never stands in a file or a log.
  const codes = new Map<string, Code<For>>();

  function clear(): void {
    for (const [name, code] of codes) if (code.until <= Date.now()) codes.delete(name);
  }

  return {
    make(madeBy: string | null, what = null as For, isShared = false): { code: string; until: number; shared: string | null } {
      clear();
      let name = half();
      while (codes.has(name)) name = half();
      const code = { secret: half(), until: Date.now() + minutes * minute, tries: 0, madeBy, what, shared: isShared ? randomBytes(32).toString('base64url') : null };
      codes.set(name, code);
      made?.(name, code.until);
      return { code: `${name}-${code.secret}`, until: code.until, shared: code.shared };
    },
    /** Finds the code and spends it in one step. When `letIn` throws, the code is still good. Null: no such code. */
    spend<T>(text: string, letIn: (what: For, key: string | undefined, madeBy: string | null) => T, { proof = '', isOverheard = false } = {}): T | null {
      clear();
      const typed = typedIn(text);
      const name = nameOf(text);
      const code = codes.get(name);
      if (!code) return null;
      if (code.secret !== typed.slice(4)) {
        code.tries++;
        if (code.tries >= mostTries) codes.delete(name);
        return null;
      }
      if (code.shared !== null ? !isSame(proof, keyed(code.shared, `pair ${typed}`)) : isOverheard) return null;
      const result = letIn(code.what, code.shared === null ? undefined : keyed(code.shared, 'key'), code.madeBy);
      codes.delete(name);
      return result;
    },
    endThoseOf(deviceId: string): void {
      for (const [name, code] of codes) if (code.madeBy === deviceId) codes.delete(name);
    },
    endAllBut(deviceId: string): void {
      for (const [name, code] of codes) if (code.madeBy !== deviceId) codes.delete(name);
    },
  };
}

const keyed = (shared: string, text: string) => createHmac('sha256', shared).update(text).digest('hex');
const isSame = (given: string, right: string) => given.length === right.length && timingSafeEqual(Buffer.from(given), Buffer.from(right));
const typedIn = (text: string) => (text.match(/#in=([^&\s]*)/)?.[1] ?? text).toUpperCase().replace(/[^A-Z0-9]/g, '');
/** The half of a code that names it, out of whatever was typed or opened. */
export const nameOf = (text: string): string => typedIn(text).slice(0, 4);

// 32 signs: every one of them comes up equally often.
const half = () => Array.from(randomBytes(4), (byte) => signs[byte % signs.length]).join('');
