import { ProposalWishSchema, ScheduleChangeSchema, ScheduleWishSchema, SwitchWishSchema, TimesWishSchema } from '../../protocol/rounds.ts';
import { isFar } from '../auth/far.ts';
import { check, type Route } from '../http.ts';
import { Refusal } from '../refusal.ts';
import { readCall } from './events.ts';
import type { Rounds } from './rounds.ts';

/** A prompt has up to 100,000 characters, and a character up to 6 bytes in JSON. */
const longest = 700 * 1024;

export function roundRoutes(rounds: Rounds): Route[] {
  const shown = (id: string) => ({ body: { schedule: rounds.line(id) } });
  const one = '/api/rounds/:id';
  return [
    { method: 'GET', path: '/api/rounds', for: 'device', run: ({ query }) => ({ body: { schedules: rounds.lines(query.get('project')) } }) },
    { method: 'POST', path: '/api/rounds', for: 'device', takes: longest, run: async ({ body }) => shown(await rounds.make(check(ScheduleWishSchema, body))) },
    {
      method: 'POST',
      path: '/api/rounds/times',
      for: 'device',
      run({ body }) {
        const { begins, zone } = check(TimesWishSchema, body);
        return { body: { next: rounds.times(begins, zone) } };
      },
    },
    {
      method: 'POST',
      path: one,
      for: 'device',
      takes: longest,
      async run({ params, body }) {
        await rounds.change(params.id!, check(ScheduleChangeSchema, body));
        return shown(params.id!);
      },
    },
    {
      method: 'DELETE',
      path: one,
      for: 'device',
      run({ params }) {
        rounds.remove(params.id!);
        return {};
      },
    },
    { method: 'GET', path: `${one}/runs`, for: 'device', run: ({ params }) => ({ body: { runs: rounds.runs(params.id!) } }) },
    {
      method: 'POST',
      path: `${one}/run`,
      for: 'device',
      run({ params }) {
        rounds.runNow(params.id!);
        return shown(params.id!);
      },
    },
    {
      method: 'POST',
      path: `${one}/switch`,
      for: 'device',
      run({ params, body }) {
        rounds.setOn(params.id!, check(SwitchWishSchema, body).isOn);
        return shown(params.id!);
      },
    },
    {
      method: 'POST',
      path: `${one}/proposal`,
      for: 'device',
      async run({ params, body }) {
        const { agreed, at } = check(ProposalWishSchema, body);
        await rounds.decide(params.id!, agreed, at);
        return { body: { schedule: rounds.lines().find(({ id }) => id === params.id) ?? null } };
      },
    },
    { method: 'GET', path: `${one}/key`, for: 'device', secret: true, run: ({ params }) => ({ body: rounds.keyOf(params.id!) }) },
    { method: 'POST', path: `${one}/key`, for: 'device', secret: true, run: ({ params }) => ({ body: rounds.newKeyOf(params.id!) }) },
    {
      method: 'POST',
      path: `${one}/call`,
      // Its signature says whether it may.
      for: 'anyone',
      secret: true,
      takes: 'stream',
      async run({ params, headers, sent, isPage }) {
        if (isPage || isFar(headers)) throw new Refusal(403, 'from-far', 'Calls are taken from programs on this computer and in your own network only.');
        const state = rounds.call(params.id!, await readCall(headers, sent));
        return { status: state === 'taken' ? 202 : 200, body: { state } };
      },
    },
  ];
}
