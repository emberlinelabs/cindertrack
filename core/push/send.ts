import { createHash } from 'node:crypto';
import { generateRequestDetails } from 'web-push';
import type { Ports } from '../live/ports.ts';
import type { Keys } from './keys.ts';
import type { Ring } from './words.ts';
import { whyOf } from '../../adapters/why.ts';

/** `fetch`, or what stands in for it in a test. */
export type Post = (address: string, init: RequestInit) => Promise<Response>;

export interface Sent {
  deviceId: string;
  /** Null: the push service took it. */
  error: string | null;
}

// Apple refuses a contact that cannot exist.
const contact = 'https://www.npmjs.com/package/cindertrack';
const keptFor = 24 * 60 * 60;
const answersWithin = 30_000;
const usualWait = 5_000;
const longestWait = 5 * 60_000;

export type Sender = ReturnType<typeof createSender>;

export function createSender(parts: { keys: Keys; subscriptions: Pick<Ports['subscriptions'], 'list' | 'remove'>; post?: Post }) {
  const { keys, subscriptions, post = fetch } = parts;
  /** One line of rings for each address: they come in order, and one that hangs holds up only its own. */
  const lines = new Map<string, Promise<unknown>>();

  type Address = ReturnType<Ports['subscriptions']['list']>[number];

  async function once(to: Address, ring: Ring, urgent: boolean): Promise<{ error: string | null; again: number | null }> {
    const { endpoint } = to;
    const service = new URL(endpoint).host;
    try {
      const { headers, body } = generateRequestDetails(to, payloadOf(ring, to.keys.origin), {
        vapidDetails: { subject: contact, ...keys },
        TTL: keptFor,
        urgency: urgent ? 'high' : 'normal',
        // A phone that was off gets only the last ring of a topic.
        topic: createHash('sha256').update(ring.tag).digest('base64url').slice(0, 32),
      });
      const { 'Content-Length': _, ...sent } = headers as Record<string, string>;
      const answer = await post(endpoint, { method: 'POST', headers: sent, body: new Uint8Array(body), redirect: 'error', signal: AbortSignal.timeout(answersWithin) });
      const words = await answer.text();
      if (answer.ok) return { error: null, again: null };
      if (answer.status === 404 || answer.status === 410) {
        subscriptions.remove(endpoint);
        return { error: `${service} no longer knows this device`, again: null };
      }
      const isBusy = answer.status === 429 || answer.status >= 500;
      const wait = Number(answer.headers.get('retry-after')) * 1000 || usualWait;
      return { error: `${service} answered ${answer.status}: ${clean(words, to)}`, again: isBusy ? Math.min(wait, longestWait) : null };
    } catch (error) {
      return { error: `${service} could not be reached: ${clean(whyOf(error), to)}`, again: usualWait };
    }
  }

  async function deliver(to: Address, ring: Ring, urgent: boolean, stands: () => boolean): Promise<Sent> {
    const { deviceId } = to;
    const isThere = () => subscriptions.list().some((one) => one.endpoint === to.endpoint && one.deviceId === deviceId);
    if (!isThere()) return { deviceId, error: 'This device was taken off' };
    let result = await once(to, ring, urgent);
    if (result.again !== null) {
      await new Promise((resolve) => setTimeout(resolve, result.again!));
      if (stands() && isThere()) result = await once(to, ring, urgent);
    }
    if (result.error) console.error(`A ring did not get through: ${result.error}`);
    return { deviceId, error: result.error };
  }

  return {
    /** To every device that wants rings, or to one. `stands`: asked before a second try. Never throws for a device that cannot be rung. */
    async send(ring: Ring, { urgent, only, stands = () => true }: { urgent: boolean; only?: string; stands?: () => boolean }): Promise<Sent[]> {
      const to = subscriptions.list().filter(({ deviceId }) => !only || deviceId === only);
      return Promise.all(
        to.map((address) => {
          const { endpoint } = address;
          const sent = (lines.get(endpoint) ?? Promise.resolve()).catch(() => {}).then(() => deliver(address, ring, urgent, stands));
          lines.set(endpoint, sent);
          const tidy = () => void (lines.get(endpoint) === sent && lines.delete(endpoint));
          sent.then(tidy, tidy);
          return sent;
        }),
      );
    },
  };
}

/**
 * Beside the fields our worker reads, the form that needs no worker (https://www.w3.org/TR/push-api/, "declarative"): Safari from 18.4 shows it and opens its
 * address by itself, so an iPhone that has thrown the worker away still rings. `mutable`: the worker goes first where there is one.
 */
const withForm = ({ title, body, badge, chatId, goalId, ...ring }: Ring, origin: string | undefined) => {
  const all = { ...ring, title, body, badge, chatId, goalId };
  if (!origin) return all;
  const where = goalId ? `/goal/${encodeURIComponent(goalId)}` : chatId ? `/chat/${encodeURIComponent(chatId)}` : '/';
  return { ...all, web_push: 8030, notification: { title, body, navigate: origin + where, app_badge: String(badge), mutable: true } };
};

/** A push service takes 4,096 bytes, of which the encryption needs a hundred. What does not fit is left to the page. */
export function payloadOf(ring: Ring, origin: string | undefined): string {
  const whole = JSON.stringify(withForm(ring, origin));
  const { about: _, ...bare } = ring;
  return Buffer.byteLength(whole) <= 3900 ? whole : JSON.stringify(withForm(bare, origin));
}

/** The address is the key to ring this device: it never stands in a log, even when the service says it back. */
const clean = (words: string, { endpoint }: { endpoint: string }) =>
  words.replaceAll(endpoint, '…').replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, 200);
