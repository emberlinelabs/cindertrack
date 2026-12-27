import { fork, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { act as inReact, renderHook, waitFor } from '@testing-library/react';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { WebSocket as NodeSocket } from 'ws';
import type { Item } from '../../../protocol/items.ts';
import { act } from '../act.ts';
import { closeLive, openLive } from '../here.ts';
import { useChatRows, useLineState, useWaiting } from '../use-store.ts';

let core: ChildProcess;
let port: number;
let token: string;
const answers = new Map<number, (result: any) => void>();
let calls = 0;
const ask = (call: string, ...args: unknown[]) =>
  new Promise<any>((resolve) => {
    answers.set(++calls, resolve);
    core.send({ id: calls, call, args });
  });
const says = (itemId: string, add: string) => ({ type: 'words', itemId, who: 'agent', add });

beforeAll(async () => {
  core = fork(path.join(import.meta.dirname, '../../../tests/house-process.ts'));
  core.on('message', ({ id, result }: { id: number; result: unknown }) => answers.get(id)?.(result));
  port = await new Promise((resolve) => answers.set(0, resolve));
  ({ token } = await ask('pair'));
  await ask('addChat', 'c');
});
afterAll(() => {
  closeLive();
  core.disconnect();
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
