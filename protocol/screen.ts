import { z } from 'zod';

/**
 * The pages an agent can put before the person: those of the panel beside a chat, and nothing else. What the person holds an agent with has no name
 * here: the settings, a question for a permission, the message box, what lands a goal.
 */
export const shownPages = ['changes', 'files', 'terminal', 'browser', 'simulator', 'flow', 'stats', 'goals', 'surface'] as const;

/** `path`: a file and its line, the id of a terminal or of a screen an agent made. Left out: the page as it is. */
export const ShowSchema = z.object({ view: z.enum(shownPages), path: z.string().max(4096).optional() });
export type Show = z.infer<typeof ShowSchema>;

/** What a window made of it. `offered`: it has no room for both, or the person closed that page: a button says so. */
export const HowShownSchema = z.enum(['shown', 'offered']);
export type HowShown = z.infer<typeof HowShownSchema>;
