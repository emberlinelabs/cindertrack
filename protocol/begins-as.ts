import { z } from 'zod';

// Apart from the other files of the agents (`agent-files.ts`): the box of a new chat asks for this one, and the first page is to stay light.

export const SideSchema = z.enum(['person', 'project']);
/** `GET as?agent=`: what a chat of this agent can begin as: the person's own agents, and the profiles of its settings; without a `side` those its program brings along. */
export const BeginsAsSchema = z.object({ all: z.array(z.object({ name: z.string(), about: z.string(), side: SideSchema.optional() })) });
