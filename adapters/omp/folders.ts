import path from 'node:path';

import { homeOf } from '../pi/find.ts';

/** Where OMP keeps what is its own. It heeds the variables of Pi, from which it comes, but a "~" in them is to it a name like any other. */

/** Settings, sign-ins, sessions. shortcut: not where `XDG_*` moves them to, until somebody keeps them there; OMP itself finds a chat of ours all the same. */
export function agentFolderOf(environment: NodeJS.ProcessEnv): string {
  const root = path.join(homeOf(environment), environment.PI_CONFIG_DIR || '.omp');
  // A profile has a folder of its own, and an empty name takes the older variable's away.
  const profile = environment.OMP_PROFILE ?? environment.PI_PROFILE;
  if (profile) return path.join(root, 'profiles', profile, 'agent');
  return environment.PI_CODING_AGENT_DIR ? path.resolve(environment.PI_CODING_AGENT_DIR) : path.join(root, 'agent');
}

export const sessionFolders = (environment: NodeJS.ProcessEnv): string[] => [
  ...new Set([...(environment.PI_CODING_AGENT_SESSION_DIR ? [path.resolve(environment.PI_CODING_AGENT_SESSION_DIR)] : []), path.join(agentFolderOf(environment), 'sessions')]),
];
