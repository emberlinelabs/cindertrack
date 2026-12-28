// A page on a phone that has scanned the picture for the same Wi-Fi, as `web/live/key.ts` and `web/start/sign-in.tsx` do it.
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';

const keyed = (key: string, text: string) => createHmac('sha256', key).update(text).digest('hex');

export function pageOver(link: string) {
  const [, address, shown, shared] = /^(.+)\/#in=(.+)&with=(.+)$/.exec(link) as unknown as [string, string, string, string];
  const code = shown.replace('-', '');
  const post = (where: string, body: object, headers: Record<string, string> = {}) =>
    fetch(address + where, { method: 'POST', headers: { origin: address, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  /** As it is right, but for what is named. */
  const pair = (other: { code?: string; proof?: string | undefined }) => post('/api/pair', { code, proof: keyed(shared, `pair ${code}`), ...other });
  return {
    address,
    pair,
    async signIn() {
      const answer = await pair({});
      assert.equal(answer.status, 200);
      const paired = (await answer.json()) as { key?: string };
      const cookie = answer.headers.get('set-cookie')!.split(';')[0]!;
      const met = (await (await post('/api/door', {}, { cookie })).json()) as { door: string; key?: string; isOverheard?: boolean };
      const key = keyed(shared, 'key');
      const proof = (method: string, where: string, at = Date.now()) => {
        const word = randomBytes(16).toString('hex');
        return `${at}.${word}.${keyed(key, `once ${met.door} ${at} ${word} ${method} ${where}`)}`;
      };
      const go = (method: string, where: string, body?: object) =>
        (body ? post(where, body, { cookie, 'x-cindertrack-proof': proof(method, where) }) : fetch(address + where, { method, headers: { ...(method !== 'GET' && { origin: address }), cookie, 'x-cindertrack-proof': proof(method, where) } }));
      return { paired, met, cookie, proof, usual: keyed(key, `door ${met.door}`), go };
    },
  };
}
