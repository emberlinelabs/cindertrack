import { z } from 'zod';

/** `GET /api/chats/:id/proposals`: work the agent of a chat proposes. `POST …/proposals/end` `{ id }`: the person took it up, or dropped it. */
export const ProposalsSchema = z.object({ proposals: z.array(z.object({ id: z.string(), title: z.string(), prompt: z.string() })) });
export type Proposals = z.infer<typeof ProposalsSchema>;
