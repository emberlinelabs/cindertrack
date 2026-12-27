import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { isOlder } from '../../newest.mjs';
import { UpdateToSchema, type Release, type Restart } from '../../protocol/more-settings.ts';
import type { Topic } from '../../protocol/wire.ts';
import { run, RunError } from '../git/run.ts';
import { check, type Route } from '../http.ts';
import { coreBy, nodeNow, programAt, root } from '../programs.ts';
import { Refusal } from '../refusal.ts';
import { readableFrom } from '../store/steps.ts';
import { version } from '../version.ts';
import { bringVersion } from './bring.ts';
import { noteIn } from './notes.ts';
import { goOver } from './over.ts';
import { TriedSchema, type Tried } from './try-out.ts';

/** A copy of a large database takes its time. */
const mostTrying = 10 * 60_000;

/** The program that a start from our folder would run now: another one, once it was built or brought anew beneath this core. */
export async function programNow(): Promise<string> {
  const { programAt } = (await import(pathToFileURL(path.join(root, 'built.mjs')).href)) as { programAt(name: string): string };
  return programAt('core/main');
}

interface UpdatesPorts {
  data: string;
  news(topic: Topic): void;
  /** Ends this core in good order and goes on as the command that `next` gives then. */
  restart(next: () => string[]): void;
  newer(): Release | null;
  environment?: NodeJS.ProcessEnv;
  /** For tests. */
  bring?: typeof bringVersion;
  tryIt?: (root: string) => Promise<Tried>;
}

/** One line of what a program said when it went wrong: ours says a sentence, a crash has its error somewhere above where it came from. */
export function whyIn(said: string): string {
  const lines = said.trim().split('\n');
  return (lines.find((line) => /^\w*Error\b.*: /.test(line)) ?? lines.at(-1)!).trim();
}

async function trying(root: string, data: string, environment: NodeJS.ProcessEnv): Promise<Tried> {
  const { out } = await run(nodeNow(), [path.join(root, 'cindertrack.mjs'), 'try-out'], homedir(), { env: { ...environment, CINDERTRACK_HOME: data } as Record<string, string>, time: mostTrying });
  return TriedSchema.parse(JSON.parse(String(out).trim().split('\n').at(-1)!));
}

/** Another version of CinderTrack in the place of this one: tried with a copy of the data first, and then for a while with a way back. */
export function updatesOn({ data, news, restart, newer, environment = process.env, bring = bringVersion, tryIt = (root) => trying(root, data, environment) }: UpdatesPorts) {
  let under: Restart['under'] = null;
  /** What went wrong before anything was changed. What did not hold afterwards stands in the notes. */
  let refused: Restart['failed'] = null;
  const step = (next: typeof under) => {
    under = next;
    news('restart');
  };

  /** Throws where the other one does not go, and then nothing was changed. */
  async function overTo(root: string): Promise<void> {
    const { version, program, knows, took } = await tryIt(root);
    const own = programAt('core/main');
    const command = coreBy(program);
    // Where an update has taken our files away there is nothing to go back to.
    const next = () => (existsSync(own) ? goOver(data, { to: { version, root, program, knows }, command, took, back: coreBy(own) }) : command);
    // The answer of whoever asked goes first.
    setTimeout(restart, 200, next);
  }

  async function begin(version: string, rootOf: () => Promise<string>): Promise<void> {
    refused = null;
    step({ version, step: 'fetching' });
    try {
      const root = await rootOf();
      step({ version, step: 'trying' });
      await overTo(root);
      step({ version, step: 'going' });
    } catch (error) {
      console.error(`CinderTrack ${version} could not take over:`, error);
      const why = error instanceof RunError ? whyIn(error.said) || error.message : (error as Error).message;
      refused = { version, at: Date.now(), why, isBare: false };
      step(null);
    }
  }

  /** A new build in our own folder. */
  async function overToBuild(): Promise<void> {
    if (under) return;
    step({ version, step: 'trying' });
    try {
      await overTo(root);
    } catch (error) {
      step(null);
      throw error;
    }
  }

  /** The one before, where it is another one and not only another build, and can work with the data as they are now. */
  const before = () => {
    const one = noteIn(data)?.before;
    return one && isOlder(one.version, version) && one.knows >= readableFrom && existsSync(path.join(one.root, 'cindertrack.mjs')) ? one : null;
  };
  /** Not a checkout, which whoever works in it brings up to date; and the desktop app has a way of its own. */
  const can = process.platform !== 'win32' && !environment.CINDERTRACK_IN_APP && (root.includes(`${path.sep}node_modules${path.sep}`) || Boolean(environment.CINDERTRACK_TEST_RELEASES));

  const routes: Route[] = [
    {
      method: 'POST',
      path: '/api/update',
      for: 'computer',
      run({ body }) {
        const { to } = check(UpdateToSchema, body);
        // Pressed on two devices it is one update.
        if (under) return {};
        if (!can) throw new Refusal(409, 'cannot', 'This CinderTrack is brought up to date where it came from.');
        const [release, back] = [newer(), before()];
        if (to === 'newer' && release) void begin(release.version, async () => (await bring(data, release.version, environment)).root);
        else if (to === 'before' && back) void begin(back.version, async () => back.root);
        else throw new Refusal(409, 'no-version', 'That version is not there any more.');
        return {};
      },
    },
  ];
  return {
    routes,
    overToBuild,
    isUnder: () => under !== null,
    now: (): Pick<Restart, 'under' | 'failed' | 'before' | 'press'> => {
      const failed = noteIn(data)?.failed;
      return { under, failed: refused ?? (failed ? { version: failed.version, at: failed.at, why: null, isBare: failed.isBare } : null), before: before()?.version ?? null, press: can };
    },
  };
}
