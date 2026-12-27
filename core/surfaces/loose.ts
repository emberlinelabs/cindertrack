import { randomBytes } from 'node:crypto';
import { z } from 'zod';

import { LoosePageSchema } from '../../protocol/talk.ts';
import { check, type Route } from '../http.ts';
import { Refusal } from '../refusal.ts';
import { answerWith } from './page.ts';

const mostBytes = 2 * 1024 * 1024;
/** Of one device: enough for what stands open, and nobody fills the memory with it. */
const mostKept = 12;
const WishSchema = z.object({ html: z.string().min(1).max(mostBytes) });

/**
 * A page that stands in an answer, to be looked at once and kept nowhere: it goes into the same closed frame as an agent's own surface, which
 * only an address of ours can give it. The address is good for the device that asked, until the core ends or it has asked for others.
 */
export function looseRoutes(): Route[] {
  const kept = new Map<string, { deviceId: string; html: string }>();
  return [
    {
      method: 'POST',
      path: '/api/loose-pages',
      for: 'device',
      // As JSON a letter takes up to six bytes for one.
      takes: 6 * mostBytes,
      run({ body }, device) {
        const { html } = check(WishSchema, body);
        const ticket = randomBytes(24).toString('base64url');
        kept.set(ticket, { deviceId: device.id, html });
        const own = [...kept].filter(([, { deviceId }]) => deviceId === device.id);
        for (const [old] of own.slice(0, -mostKept)) kept.delete(old);
        return { body: { address: `/api/loose-pages/${ticket}` } satisfies z.infer<typeof LoosePageSchema> };
      },
    },
    {
      method: 'GET',
      path: '/api/loose-pages/:ticket',
      for: 'device',
      ticket: true,
      run({ params, headers: sent }, device) {
        if (sent['sec-fetch-dest'] !== 'iframe') throw new Refusal(403, 'only-framed', 'This page is only shown within CinderTrack.');
        const page = kept.get(params.ticket!);
        if (page?.deviceId !== device.id) throw new Refusal(404, 'not-found', 'This page is not shown any more.');
        return answerWith(page.html);
      },
    },
  ];
}
