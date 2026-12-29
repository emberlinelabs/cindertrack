import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { pipeline } from 'node:stream/promises';
import { isOlder } from '../newest.mjs';
import type { AppUpdate, Desktop } from '../web/frame/desktop.ts';

export type Wish = NonNullable<Parameters<NonNullable<Desktop['update']>>[0]>;

/** How this system takes a newer version of the app. */
export interface Way {
  /** Whether agents and terminals end with the app that goes: their programs lie in it. */
  endsWork: boolean;
  /** The name of its file in the release. */
  file(version: string): string;
  /** Looks at a file that was fetched before anybody is told of it. */
  ready?(file: string, version: string): Promise<void>;
  /** Puts it in the place of this app and starts it. Comes back only if that was not wanted or did not work. `sum`: what the file has to be, for whoever takes it with more rights than ours. */
  take(file: string, sum: string): Promise<void>;
}

const again = 3_600_000;

/** The app brings its own newer version: it fetches the file of this system, holds it against the sums of the release, and takes it at a press. */
export function updateOn({ ours, home, way, from, ask, say, now, silence = 60_000 }: {
  ours: string; home: string; way: Way; from: string; ask: typeof fetch; say(key: 'updateNone' | 'updateBroken' | 'updateSilent'): string; now(): number;
  /** So long without a single byte, and the line is dead. */
  silence?: number;
}) {
  const folder = path.join(home, 'update');
  const file = path.join(home, 'update.json');
  let next: AppUpdate['next'] = null;
  let failedAt = 0;
  /** Of the file that is ready. In our memory, for what lies on the disk anybody can change who runs as this person. */
  let itsSum = '';
  let isTaking = false;
  // Of what lies there only a version that was fetched and not taken yet is of use.
  clear((name) => isOlder(ours, /\d+\.\d+\.\d+/.exec(name)?.[0] ?? ''));

  const isByItself = () => {
    try {
      return (JSON.parse(readFileSync(file, 'utf8')) as { byItself?: unknown }).byItself !== false;
    } catch {
      // Nobody has said anything yet.
      return true;
    }
  };
  const standing = (): AppUpdate => ({ byItself: isByItself(), endsWork: way.endsWork, next });

  function clear(stays: (name: string) => boolean): void {
    try {
      for (const name of existsSync(folder) ? readdirSync(folder) : []) if (!stays(name)) rmSync(path.join(folder, name), { recursive: true, force: true });
    } catch {
      // On Windows the installer that started us may still be at it; the next start takes it away.
    }
  }

  function failed(error: unknown): void {
    failedAt = now();
    next = { ...next!, step: 'failed', why: (error as Error).message };
  }

  async function bring(version: string): Promise<void> {
    next = { version, step: 'fetching', share: 0, why: null };
    try {
      const target = path.join(folder, way.file(version));
      mkdirSync(folder, { recursive: true });
      clear((name) => name === way.file(version));
      const sum = await sumIn(version, way.file(version));
      if (!existsSync(target) || (await sumOf(createReadStream(target))) !== sum) await fetchTo(target, version, sum);
      await way.ready?.(target, version);
      itsSum = sum;
      next = { version, step: 'ready', share: 1, why: null };
    } catch (error) {
      failed(error);
    }
  }

  /** A file of the release, piece by piece. */
  async function* load(version: string, name: string, heard: (share: number) => void = () => {}): AsyncGenerator<Uint8Array> {
    const dead = new AbortController();
    const wait = setTimeout(() => dead.abort(), silence);
    try {
      const response = await ask(`${from}/releases/download/v${version}/${name}`, { signal: dead.signal });
      if (!response.ok || !response.body) throw new Error(`${name}: ${response.status} ${response.statusText}`);
      const whole = Number(response.headers.get('content-length'));
      let here = 0;
      for await (const some of response.body) {
        wait.refresh();
        here += some.length;
        if (whole > 0) heard(Math.min(here / whole, 1));
        yield some;
      }
    } catch (error) {
      throw dead.signal.aborted ? new Error(say('updateSilent')) : error;
    } finally {
      clearTimeout(wait);
    }
  }

  /** What the release says its file is. */
  async function sumIn(version: string, name: string): Promise<string> {
    const lines = (await text(load(version, 'SHA256SUMS.txt'))).split('\n').map((line) => line.trim().split(/\s+\*?/));
    const sum = lines.find(([, its]) => its === name)?.[0];
    if (!sum) throw new Error(say('updateNone'));
    return sum;
  }

  async function fetchTo(target: string, version: string, sum: string): Promise<void> {
    const part = `${target}.part`;
    try {
      await pipeline(load(version, path.basename(target), (share) => (next = { ...next!, share })), createWriteStream(part));
      if ((await sumOf(createReadStream(part))) !== sum) throw new Error(say('updateBroken'));
      renameSync(part, target);
    } finally {
      rmSync(part, { force: true });
    }
  }

  /** It may have lain there for days. */
  async function take(version: string): Promise<void> {
    if (isTaking) return;
    isTaking = true;
    try {
      const file = path.join(folder, way.file(version));
      if ((await sumOf(createReadStream(file))) !== itsSum) throw new Error(say('updateBroken'));
      await way.take(file, itsSum);
    } catch (error) {
      failed(error);
    } finally {
      isTaking = false;
    }
  }

  return {
    now: standing,
    /** What the core says is out, at each look; null: nothing, or nobody wants to know. */
    hear(version: string | null): void {
      if (next?.step === 'fetching' || isTaking) return;
      // It becomes part of an address and of a path.
      if (!version || !/^\d+\.\d+\.\d+$/.test(version) || !isOlder(ours, version)) return void (next = null);
      if (next?.version !== version) next = { version, step: 'waits', share: 0, why: null };
      if (isByItself() && (next.step === 'waits' || (next.step === 'failed' && now() - failedAt >= again))) void bring(version);
    },
    async wish(wish?: Wish): Promise<AppUpdate> {
      if (wish === 'by-itself' || wish === 'by-hand') writeFileSync(file, JSON.stringify({ byItself: wish === 'by-itself' }));
      if (wish === 'fetch' && next && next.step !== 'fetching' && next.step !== 'ready') void bring(next.version);
      if (wish === 'restart' && next?.step === 'ready') await take(next.version);
      return standing();
    },
  };
}

async function sumOf(bytes: AsyncIterable<Buffer>): Promise<string> {
  const hash = createHash('sha256');
  for await (const some of bytes) hash.update(some);
  return hash.digest('hex');
}
