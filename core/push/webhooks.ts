import http from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import type { z } from 'zod';

import { newId } from '../../protocol/ids.ts';
import type { Item } from '../../protocol/items.ts';
import { WebhookWishSchema, type Delivery, type HookEvent, type Webhook } from '../../protocol/rings.ts';
import { netsHere, placeOf, resolveHere } from '../browser/rules.ts';
import type { Clock } from '../chats/clock.ts';
import { check, type Route } from '../http.ts';
import type { Ports } from '../live/ports.ts';
import { Refusal } from '../refusal.ts';
import { newKey, sign } from '../rounds/events.ts';
import type { Seal } from '../store/seal.ts';
import { listenForNews } from './news.ts';
import { look, type Matter } from './when.ts';

const minute = 60_000;
/** After each try that failed, so long until the next. Then it is given up. */
const rests = [1, 5, 30, 120, 360].map((minutes) => minutes * minute);
const longest = 10_000;
const mostHooks = 10;
const mostSent = 50;
const mostWords = 2_000;

type Kept = Webhook & { key: string };
/** `body` is what is sent, the same at every try. */
type Sent = Delivery & { body: string };

const events: Record<Matter['kind'], HookEvent> = { asks: 'needs-you', ready: 'ready', failed: 'failed', limit: 'failed', done: 'done' };
/** A place of this computer or its network, typed as such. */
const isInner = (host: string) => (isIP(host) !== 0 ? placeOf(host, netsHere()) !== 'web' : /(?:^|\.)localhost$|\.local$/i.test(host));
const hostIn = (url: URL) => url.hostname.replace(/^\[|\]$/g, '');

export interface WebhookPorts {
  ports: Pick<Ports, 'lists' | 'rowsOf' | 'onChange' | 'olderRows' | 'settings'>;
  seal: Seal;
  clock: Clock;
  /** Of an invited person: their calls never go to this computer or its network, whatever they typed. */
  isGuest?: boolean;
  /** For tests. */
  resolve?(host: string): Promise<string[]>;
}

/** Calls addresses of the person when a chat or goal has news for them. What waits to be sent stands in the settings, so that a restart loses none. */
export function createWebhooks({ ports, seal, clock, isGuest = false, resolve = resolveHere }: WebhookPorts) {
  const { settings } = ports;
  const kept = () => (settings.get('webhooks') ?? []) as Kept[];
  const log = () => (settings.get('webhook-sent') ?? []) as Sent[];
  const keepLog = (all: Sent[]) => settings.set('webhook-sent', all.slice(-mostSent));
  let callOff: (() => void) | null = null;
  let isClosed = false;
  /** Those on their way: two timers must not send one twice. */
  const going = new Set<string>();

  // ---- What there is to tell

  const quiet = listenForNews({
    ports, wantsDone: () => kept().some(({ on, events: its }) => on && its.includes('done')),
    hear: (found) => {
      const wanted = new Set(kept().filter(({ on }) => on).flatMap(({ events: its }) => its));
      for (const matter of found) if (wanted.has(events[matter.kind])) clock.at(matter.due, () => tell(matter));
    },
  });

  /** An end is believed a moment later, as for a ring. shortcut: a core that ends within that moment tells nobody of it; what waits would have to be written down first. */
  function tell(matter: Matter): void {
    if (isClosed) return;
    try {
      const all = ports.lists({ projects: [], chats: [matter.chatId], goals: matter.goalId ? [matter.goalId] : [], surfaces: [] });
      const [chat = null] = all.chats;
      const [goal = null] = all.goals;
      if (look(matter, { chat, goal, screens: [] }, matter.due).do !== 'ring') return;
      const event = events[matter.kind];
      const hooks = kept().filter((hook) => hook.on && hook.events.includes(event));
      if (hooks.length === 0) return;
      const facts = {
        event, at: new Date(matter.at).toISOString(), chat: matter.chatId, goal: matter.goalId, project: chat?.projectId ?? goal?.projectId ?? null,
        ...(matter.kind === 'limit' && { why: 'limit' }), ...(matter.kind === 'asks' && { asks: matter.about ?? 'question' }), path: matter.goalId ? `/goal/${matter.goalId}` : `/chat/${matter.chatId}`,
      };
      const words = hooks.some((hook) => hook.words) ? { title: goal?.title ?? chat?.title ?? '', words: lastWords(matter.chatId) } : {};
      put(hooks.map((hook) => ({ hook: hook.id, event, body: JSON.stringify({ ...facts, ...(hook.words && words) }) })));
    } catch (error) {
      console.error('What webhooks had to tell could not be written down:', error);
    }
  }
  function lastWords(chatId: string): string {
    const said = ports.olderRows(chatId, null, 100)?.items.findLast((item): item is Item & { kind: 'words' } => item.kind === 'words' && item.body.who === 'agent');
    return said?.body.text.slice(-mostWords) ?? '';
  }

  // ---- Sending

  function put(all: Pick<Sent, 'hook' | 'event' | 'body'>[]): Sent[] {
    const fresh = all.map((one): Sent => ({ id: newId(), at: clock.now(), tries: 0, state: 'waiting', code: null, why: null, next: clock.now(), ...one }));
    keepLog([...log(), ...fresh]);
    arm();
    return fresh;
  }
  function change(id: string, part: Partial<Sent>): void {
    keepLog(log().map((one) => (one.id === id ? { ...one, ...part } : one)));
  }

  function arm(): void {
    callOff?.();
    callOff = null;
    const times = log().filter(({ state, id }) => state === 'waiting' && !going.has(id)).map(({ next }) => next ?? 0);
    if (!isClosed && times.length > 0) callOff = clock.at(Math.min(...times), sendWhatIsDue);
  }
  function sendWhatIsDue(): void {
    if (isClosed) return;
    for (const one of log()) if (one.state === 'waiting' && (one.next ?? 0) <= clock.now() && !going.has(one.id)) void send(one);
    arm();
  }

  async function send(one: Sent): Promise<void> {
    going.add(one.id);
    try {
      const hook = kept().find(({ id }) => id === one.hook);
      const key = hook && seal.open(hook.key);
      const { code, why } = !hook ? { code: null, why: 'This webhook is gone.' } : key == null ? { code: null, why: 'The key of this webhook cannot be read any more. Remove it and make it again.' } : await call(hook.address, key, one);
      if (isClosed) return;
      const tries = one.tries + 1;
      const isSent = code !== null && code >= 200 && code < 300;
      // What the other side does not want it will not want later.
      const isOver = !hook || key == null || (code !== null && code >= 400 && code < 500 && ![408, 425, 429].includes(code)) || tries > rests.length || one.event === 'try';
      change(one.id, isSent ? { state: 'sent', code, why: null, tries, next: null } : { state: isOver ? 'failed' : 'waiting', code, why, tries, next: isOver ? null : clock.now() + rests[tries - 1]! });
    } catch (error) {
      if (!isClosed) console.error(`Webhook call ${one.id} could not be written down:`, error);
    } finally {
      going.delete(one.id);
      if (!isClosed) arm();
    }
  }

  /** Where an address may lead. Its name is looked up here, and only there it is called: a name that leads inside is not, unless what was typed is such a place itself. */
  async function wayTo(url: URL): Promise<string[]> {
    const host = hostIn(url);
    const found = isIP(host) ? [host] : await resolve(host);
    if (found.length === 0) throw new Refusal(409, 'no-address', 'Nobody knows this address.');
    if ((isGuest || !isInner(host)) && found.some((one) => placeOf(one, netsHere()) !== 'web')) throw new Refusal(409, 'inside', 'This name leads to this computer or its network. Type such an address as what it is, by its number.');
    return found;
  }

  async function call(address: string, key: string, { id, body, event }: Sent): Promise<{ code: number | null; why: string | null }> {
    try {
      const url = new URL(address);
      const found = await wayTo(url);
      const bytes = Buffer.from(body);
      const time = String(Math.floor(clock.now() / 1000));
      const only: LookupFunction = (_, options, done) => (options.all ? done(null, found.map((one) => ({ address: one, family: isIP(one) }))) : done(null, found[0]!, isIP(found[0]!)));
      const code = await new Promise<number>((done, fail) => {
        const asked = (url.protocol === 'https:' ? https : http).request(url, {
          method: 'POST', lookup: only, signal: AbortSignal.timeout(longest),
          headers: {
            'content-type': 'application/json', 'content-length': bytes.length, 'user-agent': 'CinderTrack', 'cindertrack-event': event,
            'cindertrack-time': time, 'cindertrack-number': id, 'cindertrack-signature': `sha256=${sign(key, { time, number: id, body: bytes }).toString('hex')}`,
          },
        }, (answer) => {
          // Nothing of the answer is of use but its number, and it leads nowhere else.
          answer.destroy();
          done(answer.statusCode ?? 0);
        });
        asked.on('error', fail).end(bytes);
      });
      return { code, why: null };
    } catch (error) {
      return { code: null, why: (error as Error).name === 'TimeoutError' ? 'There was no answer in time.' : error instanceof Refusal ? error.text : (error as Error).message.slice(0, 300) };
    }
  }

  // ---- What the person sets

  const shown = ({ key: _, ...hook }: Kept): Webhook => hook;
  async function write({ id, ...wish }: z.infer<typeof WebhookWishSchema>): Promise<{ hook: Webhook; key: string | null }> {
    const url = URL.parse(wish.address);
    if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) throw new Refusal(400, 'bad-address', 'A webhook needs an address that begins with https:// or http://, without a name and a password in it.');
    if (url.protocol === 'http:' && !isInner(hostIn(url))) throw new Refusal(400, 'bad-address', 'Out on the net only an address with https:// is called: anybody on the way could read the others.');
    await wayTo(url);
    const all = kept();
    const old = all.find((one) => one.id === id);
    if (id !== null && !old) throw new Refusal(404, 'not-found', 'There is no such webhook.');
    if (!old && all.length >= mostHooks) throw new Refusal(409, 'too-many', `At most ${mostHooks} webhooks.`);
    const key = old ? null : newKey();
    const hook: Kept = { id: old?.id ?? newId(), ...wish, address: url.href, key: old?.key ?? seal.close(key!) };
    settings.set('webhooks', old ? all.map((one) => (one.id === old.id ? hook : one)) : [...all, hook]);
    return { hook: shown(hook), key };
  }
  function drop(id: string): void {
    settings.set('webhooks', kept().filter((one) => one.id !== id));
    keepLog(log().filter((one) => one.hook !== id));
    arm();
  }
  function insist(id: string): void {
    if (!kept().some((one) => one.id === id)) throw new Refusal(404, 'not-found', 'There is no such webhook.');
  }

  const routes: Route[] = [
    { method: 'GET', path: '/api/webhooks', for: 'device', run: () => ({ body: { hooks: kept().map(shown), sent: log().toReversed().map(({ body: _, ...one }) => one) } }) },
    { method: 'POST', path: '/api/webhooks', for: 'device', secret: true, run: async ({ body }) => ({ body: await write(check(WebhookWishSchema, body)) }) },
    { method: 'DELETE', path: '/api/webhooks/:id', for: 'device', run: ({ params }) => { drop(params.id!); return {}; } },
    {
      method: 'POST', path: '/api/webhooks/:id/try', for: 'device',
      async run({ params }) {
        insist(params.id!);
        const [one] = put([{ hook: params.id!, event: 'try', body: JSON.stringify({ event: 'try', at: new Date(clock.now()).toISOString() }) }]);
        await send(one!);
        return {};
      },
    },
    {
      method: 'POST', path: '/api/webhooks/sent/:id/again', for: 'device',
      async run({ params }) {
        const one = log().find(({ id, state }) => id === params.id && state !== 'sent');
        if (!one) throw new Refusal(404, 'not-found', 'There is no such call any more.');
        if (!going.has(one.id)) await send(one);
        return {};
      },
    },
  ];
  arm();
  return {
    routes,
    close(): void {
      isClosed = true;
      quiet();
      callOff?.();
    },
  };
}
