import type { Adapter } from '../contract.ts';
import { withFence } from '../fence.ts';
import { about } from './about.ts';
import { wordsFor } from './account.ts';
import { find, models } from './find.ts';
import { limitsOf } from './limits.ts';
import { commandsOf } from './models.ts';
import { forget } from './rules.ts';
import { answerOnce } from './once.ts';
import { open } from './open.ts';
import { outside } from './outside.ts';
import { askServer, signOut } from './server.ts';

export const codex: Adapter = {
  ...about,
  abilities: {
    steer: true, takesBack: true, resume: true, branch: true, cutBack: true, images: true, changeInChat: true, fold: true, nativeGoal: true, handsOff: true,
    permissions: withFence(['ask', 'edits', 'auto', 'free', 'read', 'plan'], 'own'), fence: 'own', asks: ['permission', 'question', 'plan'],
    ownHelpers: 'can-switch-off', skills: 'per-chat', tools: 'mcp', beginsAs: true, layers: true, copyInTerminal: 'codex fork {session}', signOut: 'codex logout',
    // It speaks over a socket that is a file.
    ...(process.platform !== 'win32' && { sharesTerminal: true as const, accounts: true as const }),
  },
  find,
  models,
  commands: (environment, folder) => askServer(environment, (rpc) => commandsOf(rpc, folder)),
  readLimits: (environment) => askServer(environment, limitsOf),
  answerOnce,
  open,
  forget,
  leaveAccount: signOut,
  accountWords: wordsFor,
  ...outside,
};
