import { fork, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { act as inReact, renderHook, waitFor } from '@testing-library/react';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { WebSocket as NodeSocket } from 'ws';
import type { Item } from '../../../protocol/items.ts';
import { act } from '../act.ts';
import { closeLive, openLive } from '../here.ts';
import { keepKey, meet, proof } from '../key.ts';
import { useChatRows, useLineState, useWaiting } from '../use-store.ts';

/** `outside`: its address is open to the internet. */
async function begin(...words: 'outside'[]) {
  const core: ChildProcess = fork(path.join(import.meta.dirname, '../../../tests/house-process.ts'), words);
  const answers = new Map<number, (result: any) => void>();
  let calls = 0;
  core.on('message', ({ id, result }: { id: number; result: unknown }) => answers.get(id)?.(result));
  const port: number = await new Promise((resolve) => answers.set(0, resolve));
  const ask = (call: string, ...args: unknown[]) =>
    new Promise<any>((resolve) => {
      answers.set(++calls, resolve);
      core.send({ id: calls, call, args });
    });
  return { port, ask, end: () => core.disconnect() };
}
let core: Awaited<ReturnType<typeof begin>>;
let port: number;
let token: string;
const ask = (call: string, ...args: unknown[]) => core.ask(call, ...args);
const says = (itemId: string, add: string) => ({ type: 'words', itemId, who: 'agent', add });

beforeAll(async () => {
  core = await begin();
  ({ port } = core);
  ({ token } = await ask('pair'));
  await ask('addChat', 'c');
});
afterAll(() => {
  closeLive();
  core.end();
  vi.unstubAllGlobals();
});

test('a page sees what the core has: live, after a break, with older pages, and its own message once', async () => {
  const sockets: NodeSocket[] = [];
  vi.stubGlobal('fetch', async (where: string) => {
    const { status, body } = await ask('ask', where, token);
    return new Response(JSON.stringify(body), { status });
  });
  await ask('tell', 'c', Array.from({ length: 150 }, (_, n) => says(`w${n}`, `Words ${n}`)));
  openLive({
    open() {
      const socket = new NodeSocket(`ws://127.0.0.1:${port}/live`, { headers: { cookie: `cindertrack-${port}=${token}` } });
      // `ws` ends an unopened line with an error nobody hears.
      socket.on('error', () => {});
      sockets.push(socket);
      return socket as unknown as WebSocket;
    },
  });
  const { result } = renderHook(() => ({ line: useLineState(), chat: useChatRows('c'), waiting: useWaiting('c') }));
  await waitFor(() => expect(result.current.chat.rows).toHaveLength(60));
  expect(result.current.line.is).toBe('on');
  expect(result.current.chat.isComplete).toBe(false);

  for (const length of [120, 150]) {
    inReact(() => result.current.chat.loadOlder());
    await waitFor(() => expect(result.current.chat.rows).toHaveLength(length));
  }
  expect(result.current.chat.isComplete).toBe(true);

  await ask('tell', 'c', [says('w149', ' and more')]);
  await waitFor(() => expect(result.current.chat.rows.at(-1)!.body).toMatchObject({ text: 'Words 149 and more' }));

  inReact(() => sockets.at(-1)!.terminate());
  await waitFor(() => expect(result.current.line.is).toBe('away'));
  await ask('tell', 'c', [says('w149', ', and more'), says('w150', 'While away')]);
  let sent!: Promise<void>;
  inReact(() => void (sent = act({ type: 'send', chatId: 'c', message: { id: 'mine', text: 'Go on', files: [] } })));
  expect(result.current.waiting).toHaveLength(1);
  await sent;
  await waitFor(() => expect(result.current.waiting).toEqual([]));

  const plain = (items: Item[]) => items.map(({ lastSeq, ...item }) => item);
  const truth = plain(await ask('rows', 'c'));
  expect(truth).toHaveLength(153);
  await waitFor(() => expect(plain(result.current.chat.rows)).toEqual(truth));
});

test('a phone that is outside and is signed out from elsewhere learns it, forgets its key and asks no more', async () => {
  const far = await begin('outside');
  try {
    const { id, cookie, key } = await far.ask('letIn');
    let doors = 0;
    let lines = 0;
    vi.stubGlobal('fetch', async (where: string, { method = 'GET', headers }: { method?: string; headers?: object } = {}) => {
      if (where === '/api/door') doors++;
      const { status, body } = await far.ask('far', where, { method, headers: { ...headers, cookie } });
      return new Response(JSON.stringify(body), { status });
    });
    keepKey(key);
    openLive({
      ready: meet(),
      open(used) {
        lines++;
        const socket = new NodeSocket(`ws://127.0.0.1:${far.port}/live`, { headers: { cookie, host: 'mac.example.ts.net', origin: 'https://mac.example.ts.net', 'tailscale-funnel-request': '?1', 'x-cindertrack-proof': used } });
        socket.on('error', () => {});
        return socket as unknown as WebSocket;
      },
    });
    const { result } = renderHook(() => useLineState());
    await waitFor(() => expect(result.current.is).toBe('on'));
    const before = [lines, doors];
    await far.ask('signOut', id);
    await waitFor(() => expect(result.current.is).toBe('signed-out'));
    expect(proof()).toBe('');
    // Whether the core is only a new one it asks once, or twice where it began with a proof for the last.
    expect(lines - before[0]!).toBeLessThanOrEqual(2);
    expect(doors - before[1]!).toBeLessThanOrEqual(3);
  } finally {
    closeLive();
    far.end();
  }
});
