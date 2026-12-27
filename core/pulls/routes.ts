import { z } from 'zod';

import type { GitWays } from '../git/routes.ts';
import { FileSchema, IdSchema, RefSchema } from '../git/routes.ts';
import type { Pulls } from './pulls.ts';
import { listPulls, readPull, remarksOf, requestAt, sendReview } from './read.ts';
import { formOf } from './words.ts';

const number = z.coerce.number().int().positive();
const line = z.number().int().min(1);
const ReviewSchema = z.object({
  number: z.number().int().positive(), from: IdSchema, commit: IdSchema, verdict: z.enum(['comment', 'approve', 'changes']), text: z.string().max(60_000).default(''),
  remarks: z.array(z.object({ path: FileSchema, from: FileSchema.optional(), side: z.enum(['old', 'new']), first: line, last: line, text: z.string().trim().min(1).max(60_000) }).refine(({ first, last }) => first <= last, 'ends before it begins')).max(200).default([]),
});
const GiveSchema = z.object({ chat: z.string(), number: z.number().int().positive(), what: z.enum(['checks', 'remarks']), check: z.string().max(500).optional() });
const WatchSchema = z.object({ chat: z.string(), number: z.number().int().positive(), on: z.boolean() });

/** What the app asks of pull requests, below `/api/projects/:id/git/`. Those of the checked out branch alone are with the other ways of Git. */
export const pullRoutes = (pulls: Pulls) => ({ get, post, inside, at, queryOf, bodyOf }: GitWays) => [
  get('pulls', async (place) => listPulls(place.spot.top, queryOf(z.object({ search: z.string().max(500).optional() }), place).search)),
  get('pull', async (place) => readPull(place.spot.top, queryOf(z.object({ number }), place).number)),
  get('pull/remarks', async (place) => {
    const read = await requestAt(place.spot.top, queryOf(z.object({ number }), place).number);
    return read.state === 'request' ? remarksOf(place.spot.top, read.request) : read;
  }),
  post('pull/review', async (place) => sendReview(place.spot.top, bodyOf(ReviewSchema, place)), 1024 * 1024),
  get('pull/form', async ({ spot }) => ({ form: await formOf(spot.top) })),
  {
    // It changes nothing. Whoever asked and has gone is not waited for, nor paid for.
    method: 'POST' as const, path: at('pull/words'), for: 'device' as const,
    run: (request: Parameters<typeof inside>[0]) =>
      inside(request, async (place) => {
        const { chat, into } = bodyOf(z.object({ chat: z.string(), into: RefSchema }), place);
        return { body: await pulls.words(place.spot.top, chat, into, request.gone) };
      }),
  },
  post('pull/give', async (place) => pulls.give(place.request.params.id!, bodyOf(GiveSchema, place))),
  get('pull/watch', async (place) => ({ watch: pulls.watchOf(queryOf(z.object({ chat: z.string() }), place).chat) })),
  post('pull/watch', async (place) => ({ watch: await pulls.watch(place.request.params.id!, bodyOf(WatchSchema, place)) })),
];
