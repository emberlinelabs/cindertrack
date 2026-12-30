import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Release, Restart } from '../protocol/more-settings.ts';
import type { Topic } from '../protocol/wire.ts';
import { isOlder } from '../newest.mjs';
import { commandFor } from './agent-versions.ts';
import type { Route } from './http.ts';
import { root } from './programs.ts';
import { Refusal } from './refusal.ts';
import type { Store } from './store/open.ts';
import { version } from './version.ts';

const hour = 60 * 60_000;
/** More often than anybody is asked, so that a computer that slept does not wait another hour. */
const lookEvery = 5 * 60_000;
const row = 'newest-release';
/** The setting of the person. */
export const tellNewer = 'tell-newer';
/** `at`: when it was last asked. `heard`: when it last answered. */
const KeptSchema = z.object({ at: z.number(), heard: z.number().nullable().default(null), version: z.string().nullable(), page: z.string().nullable() });
const AnswerSchema = z.object({ tag_name: z.string().max(100), html_url: z.string().max(500) });

const { repository } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { repository: { url: string } };
const pages = repository.url.replace(/^git\+/, '').replace(/\.git$/, '');
/** Null: a checkout, which whoever works in it brings up to date. */
const list = process.env.CINDERTRACK_TEST_RELEASES ?? (root.includes(`${path.sep}node_modules${path.sep}`) ? pages.replace('https://github.com/', 'https://api.github.com/repos/') : null);

/** Whether a newer version is out. The public list of releases is asked once an hour and at a press, unless the person has switched it off; nothing but the question goes out. */
export function releasesOn({ store, news, now = Date.now, from = list, ours = version, ask = fetch }: { store: Store; news(topic: Topic): void; now?(): number; from?: string | null; ours?: string; ask?: typeof fetch }) {
  const kept = () => KeptSchema.safeParse(store.settings.get('all', row)).data ?? { at: 0, heard: null, version: null, page: null };
  const isOn = () => from !== null && store.settings.get('all', tellNewer) !== false;

  /** False: nobody answered, or with something else. */
  async function askNow(): Promise<boolean> {
    // The time counts also when nobody answers.
    store.settings.set('all', row, { ...kept(), at: now() });
    const answer = await ask(`${from}/releases/latest`, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15_000), redirect: 'error' }).catch(() => null);
    const said = answer?.ok ? AnswerSchema.safeParse(await answer.json().catch(() => null)).data : undefined;
    if (!said || isClosed || !said.html_url.startsWith(`${pages}/`)) return false;
    store.settings.set('all', row, { at: now(), heard: now(), version: said.tag_name.replace(/^v/, ''), page: said.html_url });
    news('restart');
    return true;
  }
  let asking: Promise<boolean> | null = null;
  const askOnce = () => (asking ??= askNow().finally(() => (asking = null)));

  const routes: Route[] = [{
    method: 'POST',
    path: '/api/releases',
    for: 'computer',
    async run() {
      if (!isOn()) throw new Refusal(409, 'off', 'CinderTrack does not ask for new versions here.');
      if (!(await askOnce())) throw new Refusal(502, 'no-answer', 'GitHub did not say which version is the newest. Try again later.');
      return {};
    },
  }];

  function newer(): Release | null {
    const { version: newest, page } = kept();
    return isOn() && newest && page && isOlder(ours, newest) ? { version: newest, page, command: commandFor(path.join(root, 'cindertrack.mjs'), { npm: 'cindertrack' }, process.env) } : null;
  }

  const checked = (): Restart['checked'] => (isOn() ? { at: kept().heard } : null);

  let isClosed = false;
  const look = async () => void (isOn() && Math.abs(now() - kept().at) >= hour && (await askOnce()));
  /** Nobody waits for it, so a full disk is said and ends nothing. */
  const tryToLook = () => look().catch((error) => console.error('Whether a newer version is out could not be written down:', error));
  const timer = setInterval(() => void tryToLook(), lookEvery).unref();
  const first = tryToLook();
  return { newer, checked, routes, first, close: () => { isClosed = true; clearInterval(timer); } };
}
