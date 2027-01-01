import type { Adapter } from '../contract.ts';
import { withFence } from '../fence.ts';
import { about } from './about.ts';
import { withOwnClosed } from './account.ts';
import { signInFor, wordsFor } from './environment.ts';
import { credits } from './credits.ts';
import { find, leaveAccount } from './find.ts';
import { readLimits } from './limits.ts';
import { answerOnce } from './once.ts';
import { agents, commands, models } from './models.ts';
import { forget } from './rules.ts';
import { openClaude } from './open.ts';
import { outside } from './outside.ts';
import { library } from './sdk.ts';
import { openInTerminal } from './terminal.ts';

export const claude: Adapter = {
  ...about,
  abilities: {
    steer: true, now: true, takesBack: true,
    resume: true,
    branch: true,
    cutBack: true,
    images: true,
    changeInChat: true,
    fold: true,
    nativeGoal: true, handsOff: true,
    permissions: withFence(['ask', 'edits', 'auto', 'free', 'read', 'plan'], 'own'),
    fence: 'own',
    asks: ['permission', 'question', 'plan', 'form'],
    ownHelpers: 'can-switch-off',
    skills: 'per-chat',
    tools: 'mcp',
    beginsAs: true,
    copyInTerminal: 'claude --resume {session} --fork-session',
    signOut: 'claude auth logout',
    // The way into its box is a script of a shell.
    ...(process.platform !== 'win32' && { sharesTerminal: true as const, accounts: true as const }),
    suggests: true,
    notesAhead: true,
    layers: true,
  },
  credits,
  find,
  signInFor,
  leaveAccount,
  accountWords: wordsFor,
  models,
  agents,
  commands,
  readLimits,
  answerOnce,
  open: (start, tell, beside) => (beside ? openInTerminal(withOwnClosed(start), tell, beside) : openClaude(withOwnClosed(start), tell)),
  forget,
  library,
  ...outside,
};
