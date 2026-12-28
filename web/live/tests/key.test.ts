// @vitest-environment-options { "url": "http://127.0.0.1:3010/" }
import { createHmac } from 'node:crypto';
import { beforeEach, expect, test, vi } from 'vitest';
import { hmac } from '../hmac.ts';

let key: typeof import('../key.ts');
let core: { door: string; key?: string };
let asked: { where: string; proof?: string }[];

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  [core, asked] = [{ door: 'one' }, []];
  vi.stubGlobal('fetch', async (where: string, { headers }: { headers?: Record<string, string> } = {}) => {
    if (where === '/api/door') return Response.json({ ...core, now: Date.now() });
    const proof = headers?.['x-cindertrack-proof'];
    asked.push({ where, proof });
    return new Response('{}', { status: proof === right('door ' + core.door) ? 200 : 401 });
  });
  key = await import('../key.ts');
});
const right = (text: string, with_ = 'the key') => createHmac('sha256', with_).update(text).digest('hex');

test('HMAC-SHA256 as Node has it, at every length around a block and beyond ASCII', () => {
  for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000]) {
    expect(hmac('k'.repeat(length), 'x'.repeat(length))).toBe(createHmac('sha256', 'k'.repeat(length)).update('x'.repeat(length)).digest('hex'));
  }
  expect(hmac('clé', 'café — €')).toBe(right('café — €', 'clé'));
});

test('what is asked for carries the proof for the core that runs, and a core that began anew is asked again', async () => {
  key.keepKey('the key');
  expect((await key.toCore('/api/projects')).status).toBe(200);
  core.door = 'two';
  const answers = await Promise.all([key.toCore('/api/a'), key.toCore('/api/b')]);
  expect(answers.map(({ status }) => status)).toEqual([200, 200]);
  expect(asked.every(({ proof }) => proof !== 'the key')).toBe(true);
});

test('while the door is asked, nothing goes out with the old proof, and it is asked once', async () => {
  key.keepKey('the key');
  await key.meet();
  core.door = 'two';
  void key.meet();
  expect((await Promise.all([key.toCore('/api/a'), key.toCore('/api/b')])).map(({ status }) => status)).toEqual([200, 200]);
  expect(asked.map(({ proof }) => proof)).toEqual(Array(2).fill(right('door two')));
});

test('where others can listen each request has a proof of its own, and a line too', async () => {
  vi.stubGlobal('location', { origin: 'http://192.168.1.5:3003', protocol: 'http:', hostname: '192.168.1.5' });
  key.keepKey('the key');
  await key.meet();
  await key.toCore('/api/a file?of=é', { method: 'POST' });
  await key.toCore('/api/a file?of=é', { method: 'POST' });
  const proofs = asked.map(({ proof }) => proof!);
  expect(new Set(proofs).size).toBe(proofs.length);
  for (const one of proofs) {
    const [at, word, mac] = one.split('.');
    expect(Math.abs(Number(at) - Date.now())).toBeLessThan(60_000);
    expect(mac).toBe(right(`once one ${at} ${word} POST /api/a%20file?of=%C3%A9`));
    expect(one).not.toContain(right('door one'));
  }
  const opened: unknown[][] = [];
  vi.stubGlobal('WebSocket', class { constructor(...its: unknown[]) { opened.push(its); } });
  key.lineToCore('/live');
  const [address, [, shown]] = opened[0] as [string, string[]];
  expect(address).toBe('ws://192.168.1.5:3003/live');
  const [at, word, mac] = shown!.split('.');
  expect(mac).toBe(right(`once one ${at} ${word} GET /live`));
  vi.unstubAllGlobals();
});

test('the answer the page asked for while its files came is taken once; one that was lost is asked for again', async () => {
  key.keepKey('the key');
  Object.assign(globalThis, { askedDoor: Promise.resolve(Response.json({ door: 'early', now: 0 })) });
  await key.meet();
  expect(key.proof()).toBe(right('door early'));
  await key.meet();
  expect(key.proof()).toBe(right('door one'));
  core.door = 'two';
  Object.assign(globalThis, { askedDoor: Promise.reject(new TypeError('Failed to fetch')) });
  await key.meet();
  expect(key.proof()).toBe(right('door two'));
});

test('signed out stays signed out: it is asked once, and once more only when there is something new', async () => {
  key.keepKey('another key');
  await key.meet();
  expect((await key.toCore('/api/a')).status).toBe(401);
  expect(asked).toHaveLength(1);
});

test('a page from before there were keys keeps the one it is given, for every page of this address', async () => {
  core.key = 'the key';
  expect((await key.toCore('/api/a')).status).toBe(200);
  expect(localStorage.getItem('cindertrack.key')).toBe('the key');
  key.keepKey(null);
  expect([localStorage.getItem('cindertrack.key'), key.proof()]).toEqual([null, '']);
});

test('an address for the browser carries a ticket for itself, never the key', () => {
  expect(key.forBrowser('/api/chats/c/files/a.png')).toBe('/api/chats/c/files/a.png');
  key.keepKey('the key');
  const [, address, day, mac] = /^(.+)&ticket=(\d+)\.(\w+)$/.exec(key.forBrowser("/api/projects/p/files/bytes?path=it's café.png"))!;
  expect(address).toMatch(/caf%C3%A9\.png$/);
  expect(mac).toBe(right(`file ${day} ${address}`).slice(0, 32));
});
