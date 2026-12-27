import { Readable } from 'node:stream';

import type { Route } from '../http.ts';
import { Refusal } from '../refusal.ts';
import { answerWith, pageAddress } from './page.ts';
import type { Surfaces } from './surfaces.ts';

export function surfaceRoutes(surfaces: Pick<Surfaces, 'page' | 'picture' | 'versions' | 'saved'>): Route[] {
  return [
    {
      method: 'GET',
      path: `${pageAddress}:ticket`,
      for: 'device',
      ticket: true,
      run({ params, headers: sent }, device) {
        // Opened in a window of its own nothing would keep the page from going to another address, with what it knows.
        if (sent['sec-fetch-dest'] !== 'iframe') throw new Refusal(403, 'only-framed', 'This page is only shown within CinderTrack.');
        const its = surfaces.page(params.ticket!, device.id);
        if (its === null) throw new Refusal(404, 'not-found', 'This page is not shown any more.');
        return answerWith(its.page, its.isGrowing);
      },
    },
    {
      method: 'GET',
      path: '/api/surfaces/:id/files/:name',
      for: 'device',
      ticket: true,
      run({ params }) {
        const picture = surfaces.picture(params.id!, params.name!);
        if (!picture) throw new Refusal(404, 'not-found', 'There is no such picture.');
        // A drawing in SVG may hold a script, which would run if somebody opened it alone.
        return { headers: { 'content-type': picture.type, 'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'", 'cache-control': 'private, max-age=31536000, immutable' }, body: Readable.from([picture.bytes]) };
      },
    },
    { method: 'GET', path: '/api/surfaces/:id/versions', for: 'device', run: ({ params }) => ({ body: { versions: surfaces.versions(params.id!) } }) },
    { method: 'GET', path: '/api/projects/:id/surfaces', for: 'device', run: ({ params }) => ({ body: { surfaces: surfaces.saved(params.id!) } }) },
  ];
}
