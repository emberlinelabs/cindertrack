import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

import { newId } from '../../protocol/ids.ts';
import type { Clock } from '../chats/clock.ts';
import { check } from '../http.ts';
import { plain } from '../plain.ts';
import { Refusal } from '../refusal.ts';
import type { ApiKey } from '../store/api.ts';
import type { Store } from '../store/open.ts';
import { repositoryOf } from './repositories.ts';

const minute = 60_000;
/** So many wrong keys are answered in a minute, whoever sends them. A right one is never held up by them. */
const mostWrong = 10;

export const KeyWishSchema = z.strictObject({
  name: z.string().trim().min(1).max(60),
  projects: z.array(z.string()).max(200).default([]),
  /** Addresses, or `owner/name`. */
  repositories: z.array(z.string().max(300)).max(200).default([]),
  budget: z.number().positive().max(1).nullable(),
  waitMinutes: z.number().int().min(1).max(7 * 24 * 60).default(60),
  free: z.boolean().default(false),
  push: z.boolean().default(false),
  endsAt: z.number().nullable(),
});

/** `version`: of the key as whoever changes it has read it. */
const KeyChangeSchema = KeyWishSchema.extend({ version: z.string() });

const hashOf = (key: string) => createHash('sha256').update(key).digest();
/** Another one as soon as anything of what the key opens or may is another. */
export const versionOf = ({ name, projects, repositories, budget, waitMinutes, free, push, endsAt }: ApiKey): string =>
  hashOf(JSON.stringify([name, projects, repositories, budget, waitMinutes, free, push, endsAt])).toString('base64url').slice(0, 16);

export type Keys = ReturnType<typeof createKeys>;

/** `mark`: as in `createDevices`. */
export function createKeys({ store, clock, mark = '' }: { store: Store; clock: Clock; mark?: string }) {
  const rows = store.api.keys;
  /** One for each key that somebody uses, to end what hangs on it. */
  const lives = new Map<string, AbortController>();
  let wrong = { since: 0, count: 0 };

  const get = (id: string): ApiKey | null => rows.list().find((key) => key.id === id) ?? null;
  const isOver = ({ endsAt }: ApiKey) => endsAt !== null && endsAt <= clock.now();
  /** Only if that is still its end by then: it may have got another one. */
  function endAt(life: AbortController, { id, endsAt }: ApiKey): void {
    if (endsAt !== null) clock.at(endsAt, () => { const key = get(id); if (!key || isOver(key)) life.abort(); });
  }

  /** What a person wants of a key, all checked. */
  function wished(wish: unknown) {
    const { name, projects, repositories, ...limits } = check(KeyWishSchema, wish);
    const known = new Set(store.shown.projects(store.projects.list()).map(({ id }) => id));
    if (projects.some((id) => !known.has(id))) throw new Refusal(404, 'not-found', 'There is no such project.');
    const named = repositories.map((one) => {
      const its = repositoryOf(/^[^/:@]+\/[^/:@]+$/.test(one.trim()) ? `https://github.com/${one.trim()}` : one);
      if (!its) throw new Refusal(400, 'bad-address', `"${one}" is no repository on GitHub. It is written as owner/name.`);
      return its.id;
    });
    if (projects.length + named.length === 0) throw new Refusal(400, 'no-place', 'A key needs at least one project or repository: it opens nothing else.');
    return { name: plain(name, 60) || 'API', projects: [...new Set(projects)], repositories: [...new Set(named)], ...limits };
  }

  function refuseWrong(isTry: boolean): never {
    const noKey = new Refusal(401, 'no-key', 'This needs a key of this CinderTrack, sent as "Authorization: Bearer ct_…".');
    if (!isTry) throw noKey;
    const now = clock.now();
    if (now - wrong.since >= minute) wrong = { since: now, count: 0 };
    wrong.count++;
    if (wrong.count > mostWrong) throw new Refusal(429, 'too-many-tries', 'Too many wrong keys. Wait a minute.', { seconds: Math.ceil((wrong.since + minute - now) / 1000) });
    throw noKey;
  }

  return {
    /** The key in this header, or a refusal. */
    letIn(authorization: string | undefined): ApiKey {
      const sent = authorization?.match(/^Bearer (ct_\S+)$/i)?.[1];
      const given = hashOf(sent ?? '');
      // All of them are looked at, each for as long as any other.
      const [key] = rows.list().filter(({ keyHash }) => timingSafeEqual(Buffer.from(keyHash, 'hex'), given));
      if (!key) return refuseWrong(sent !== undefined);
      if (isOver(key)) throw new Refusal(401, 'key-over', `The time of this key is over since ${new Date(key.endsAt!).toISOString()}.`);
      if (clock.now() - (key.usedAt ?? 0) >= minute) rows.change(key.id, { usedAt: clock.now() });
      return key;
    },
    /** Aborted in the moment the key is taken back or its time is over. */
    life(id: string): AbortSignal {
      const known = lives.get(id);
      if (known) return known.signal;
      const key = get(id);
      if (!key || isOver(key)) return AbortSignal.abort();
      const life = new AbortController();
      lives.set(id, life);
      endAt(life, key);
      return life.signal;
    },
    get,
    list: rows.list,
    isOver,
    /** `secret` is told this once and is kept nowhere. */
    make(wish: unknown): { key: ApiKey; secret: string } {
      const its = wished(wish);
      const secret = `ct_${mark}${randomBytes(32).toString('base64url')}`;
      const key: ApiKey = { id: newId(), keyHash: hashOf(secret).toString('hex'), ...its, createdAt: clock.now(), usedAt: null };
      rows.add(key);
      return { key, secret };
    },
    /** The whole of a new wish in the place of the old one, unless somebody else has changed that meanwhile: what they took away would be back. The key itself stays as it is. */
    change(id: string, given: unknown): ApiKey {
      const { version, ...wish } = check(KeyChangeSchema, given);
      const was = get(id);
      if (!was) throw new Refusal(404, 'not-found', 'There is no such key.');
      const its = wished(wish);
      if (versionOf(was) !== version) throw new Refusal(409, 'changed', 'This key was changed elsewhere meanwhile.');
      rows.change(id, its);
      const key = get(id)!;
      const life = lives.get(id);
      if (life?.signal.aborted) lives.delete(id);
      else if (life) endAt(life, key);
      return key;
    },
    remove(id: string): boolean {
      const isGone = rows.remove(id);
      lives.get(id)?.abort();
      lives.delete(id);
      return isGone;
    },
    close(): void {
      for (const life of lives.values()) life.abort();
    },
  };
}
