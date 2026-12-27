import { z } from 'zod';

import type { Proposals } from '../../protocol/letters.ts';
import { check, type Route } from '../http.ts';
import type { Letters } from './letters.ts';

const EndSchema = z.object({ id: z.string() });

/** The work an agent proposes, as the person takes it up or drops it. */
export function letterRoutes(letters: Letters): Route[] {
  return [
    { method: 'GET', path: '/api/chats/:id/proposals', for: 'device', run: ({ params }) => ({ body: { proposals: letters.proposals(params.id!) } satisfies Proposals }) },
    {
      method: 'POST',
      path: '/api/chats/:id/proposals/end',
      for: 'device',
      run({ params, body }) {
        letters.endProposal(params.id!, check(EndSchema, body).id);
        return {};
      },
    },
  ];
}
