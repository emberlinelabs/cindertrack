import { homedir } from 'node:os';
import { z } from 'zod';
import type { ShellLine } from '../protocol/shells.ts';
import { check, type Route } from './http.ts';
import { Refusal } from './refusal.ts';
import type { Shells } from './shells/shells.ts';

/** Runs a command of an agent's own in a terminal the person sees. */
export type RunSeen = (wish: { projectId: string | null; folder: string; name: string; command: string }) => Promise<ShellLine>;
export const runSeenIn = (shells: Pick<Shells, 'open' | 'openAgent'>, mayOpen = true): RunSeen => ({ projectId, folder, name, command }) =>
  mayOpen
    ? shells.open({ projectId, line: command, name })
    // For one who may open no terminal: this one ends with the command, and no shell is left behind.
    : shells.openAgent({ projectId, folder, name, run: { program: process.env.SHELL || '/bin/sh', words: ['-lc', command], environment: process.env as Record<string, string> } });

type Known = (id: string, isAway?: boolean, account?: string) => Promise<{ label: string; command: string }>;

/** Signs an agent in or out, or puts it on this computer, by its own command. What runs is what the core knows of it. */
export function agentCommandRoutes(agents: { signInOf: Known; signOutOf: Known; installOf: Known }, shells: Pick<Shells, 'open' | 'openAgent' | 'close'>, mayOpen = true): Route[] {
  const last = new Map<string, string>();
  const run = runSeenIn(shells, mayOpen);
  const route = (what: 'sign-in' | 'sign-out' | 'install', of: Known): Route => ({
    method: 'POST',
    path: `/api/agents/:id/${what}`,
    for: 'device',
    async run({ params, body }) {
      const id = params.id!;
      const { away, account } = what === 'sign-in' ? check(SignInWishSchema, body ?? {}) : { away: false };
      const { label, command } = await of(id, away, account);
      // An installer comes from far away, so it is the one the person had before their eyes.
      if (what === 'install' && check(InstallWishSchema, body).command !== command) throw new Refusal(409, 'changed', 'This agent is installed by another command by now. Look at it again.');
      // Its page went away without a word, and nobody sees that terminal any more.
      const left = last.get(id);
      if (left) await shells.close(left, true).catch(() => {});
      const shell = await run({ projectId: null, folder: homedir(), name: label, command });
      last.set(id, shell.id);
      return { body: shell };
    },
  });
  return [route('sign-in', agents.signInOf), route('sign-out', agents.signOutOf), route('install', agents.installOf)];
}
const InstallWishSchema = z.object({ command: z.string() });
/** `away`: the person sits at another computer, and a browser on this one is of no use to them. `account`: one of several with this agent, beside the person's own. */
const SignInWishSchema = z.object({ away: z.boolean().default(false), account: z.string().optional() });
