import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

import { Refused } from '../goals/states.ts';
import { check, type Answered, type Asked, type Route } from '../http.ts';
import { root } from '../programs.ts';
import { Refusal } from '../refusal.ts';
import type { ApiKey } from '../store/api.ts';
import type { agUiOver } from './ag-ui.ts';
import type { ApiChats } from './chats.ts';
import { chatLines, eventLines, type Streams } from './events.ts';
import type { ApiGoals } from './goals.ts';
import { versionOf, type Keys } from './keys.ts';

/** A wish of 20,000 letters, whatever they are. */
const mostWish = 128 * 1024;
/** A client of AG-UI sends the whole talk each time. */
const mostTalk = 1024 * 1024;

const text = z.string().trim().min(1).max(20_000);
const AnswerSchema = z.strictObject({ text, question: z.string().optional() });
const SendBackSchema = z.strictObject({ text });

export interface RoutesPorts {
  keys: Keys;
  goals: ApiGoals;
  chats: ApiChats;
  streams: Streams;
  agUi: ReturnType<typeof agUiOver>;
}

/** What a key opens, and nothing else does. */
export function outsideRoutes({ goals, chats, streams, agUi }: RoutesPorts): Route[] {
  /** The same call sent twice is one. */
  const repeatOf = ({ headers }: Asked): string | null => {
    const given = headers['idempotency-key'];
    if (given !== undefined && (typeof given !== 'string' || !/^[\x20-\x7e]{1,200}$/.test(given))) throw new Refusal(400, 'not-understood', 'An Idempotency-Key has 1 to 200 plain characters.');
    return given === undefined ? null : `http ${given}`;
  };
  type Run = (asked: Asked, key: ApiKey, id: string) => Answered | Promise<Answered>;
  const route = (method: 'GET' | 'POST', path: string, run: Run, takes?: number): Route => ({
    method, path, takes, for: 'key',
    async run(asked) {
      try {
        return await run(asked, asked.key!, asked.params.id ?? '');
      } catch (error) {
        if (error instanceof Refused) throw new Refusal(409, error.code, error.text);
        throw error;
      }
    },
  });
  /** Answers with what became of the goal. */
  const press = (what: string, act: Run): Route =>
    route('POST', `/api/v1/goals/:id/${what}`, async (asked, key, id) => {
      goals.own(key, id);
      await act(asked, key, id);
      return { body: goals.view(key, id, true) };
    }, mostWish);

  return [
    route('GET', '/api/v1/offers', async (_, key) => ({ body: await goals.offers(key) })),
    route('POST', '/api/v1/goals', async (asked, key) => ({ status: 202, body: { goalId: await goals.begin(key, asked.body, repeatOf(asked)) } }), mostWish),
    route('GET', '/api/v1/goals/:id', (_, key, id) => ({ body: goals.view(key, id, true) })),
    route('GET', '/api/v1/goals/:id/events', ({ headers, gone }, key, id) => {
      goals.own(key, id);
      const after = Number(/^\d{1,15}$/.exec(String(headers['last-event-id'] ?? ''))?.[0] ?? 0);
      // Whoever asks again by itself is told that there is nothing more.
      if (goals.isToldAll(id, after)) return { status: 204, body: Buffer.alloc(0) };
      return streams.answer(key, gone, (over) => eventLines(goals, id, after, over));
    }),
    press('answer', async ({ body }, key, id) => {
      const answer = check(AnswerSchema, body);
      await goals.answer(key, id, answer.text, answer.question);
      return {};
    }),
    press('send-back', async ({ body }, key, id) => (await goals.sendBack(key, id, check(SendBackSchema, body).text), {})),
    press('land', async (_, key, id) => (await goals.land(key, id), {})),
    press('drop', async (_, key, id) => (await goals.drop(key, id), {})),
    route('POST', '/api/v1/chats', async (asked, key) => ({ status: 202, body: { chatId: await chats.begin(key, asked.body, repeatOf(asked)) } }), mostWish),
    route('GET', '/api/v1/chats/:id', (_, key, id) => ({ body: chats.view(key, id) })),
    route('GET', '/api/v1/chats/:id/events', ({ headers, gone }, key, id) => {
      const from = chats.cursorIn(headers['last-event-id']);
      if (chats.isToldAll(key, id, from)) return { status: 204, body: Buffer.alloc(0) };
      return streams.answer(key, gone, (over) => chatLines(chats, key, id, from, over));
    }),
    ...([
      ['messages', async (asked, key, id) => chats.send(key, id, check(SendBackSchema, asked.body).text, repeatOf(asked))],
      ['answer', async ({ body }, key, id) => {
        const { text, question } = check(AnswerSchema, body);
        await chats.answer(key, id, text, question);
      }],
      ['stop', async (_, key, id) => chats.stop(key, id)],
    ] as [string, (...given: Parameters<Run>) => Promise<void>][]).map(([what, press]) => route('POST', `/api/v1/chats/:id/${what}`, async (asked, key, id) => {
      await press(asked, key, id);
      return { body: chats.view(key, id) };
    }, mostWish)),
    route('POST', '/api/v1/ag-ui', async ({ body, gone }, key) => streams.answer(key, gone, await agUi.run(key, body)), mostTalk),
  ];
}

/** For the page of the settings: the keys themselves, of which nobody sees one a second time. */
export function keyRoutes({ keys, goals, chats }: Pick<RoutesPorts, 'keys' | 'goals' | 'chats'>): Route[] {
  const line = ({ keyHash, ...key }: ApiKey) => ({ ...key, over: keys.isOver(key as ApiKey), version: versionOf(key as ApiKey) });
  return [
    { method: 'GET', path: '/api/keys', for: 'device', run: () => ({ body: keys.list().map(line) }) },
    { method: 'GET', path: '/api/keys/guide', for: 'device', run: async () => ({ body: { text: await readFile(path.join(root, 'docs/api.md'), 'utf8') } }) },
    {
      method: 'POST',
      path: '/api/keys',
      for: 'device',
      secret: true,
      run({ body }) {
        const { key, secret } = keys.make(body);
        return { body: { key: line(key), secret } };
      },
    },
    {
      method: 'POST',
      path: '/api/keys/:id',
      for: 'device',
      // It tells nothing, but it may open more to whoever has the key.
      secret: true,
      run({ params, body }) {
        const key = keys.change(params.id!, body);
        goals.keyChanged(key);
        chats.keyChanged(key);
        return { body: line(key) };
      },
    },
    {
      method: 'DELETE',
      path: '/api/keys/:id',
      for: 'device',
      async run({ params }) {
        const key = keys.get(params.id!);
        if (!key || !keys.remove(key.id)) throw new Refusal(404, 'not-found', 'There is no such key.');
        await Promise.all([goals.stopThoseOf(key), chats.stopThoseOf(key)]);
        return {};
      },
    },
  ];
}
