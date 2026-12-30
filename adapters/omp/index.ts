import type { Adapter } from '../contract.ts';
import { about } from './about.ts';
import { find } from './find.ts';
import { commands, forgetModels, models } from './models.ts';
import { open, permissions } from './open.ts';
import { outside } from './outside.ts';

export const omp: Adapter = {
  ...about,
  abilities: {
    steer: true, takesBack: true, resume: true, branch: false, cutBack: false, images: true, changeInChat: true, fold: true, nativeGoal: true, handsOff: true,
    // No fence of ours: tool servers and services that stay run in a process OMP shares with all its windows, which would stand outside.
    permissions, asks: ['permission', 'question'], ownHelpers: 'always-on', skills: 'per-chat', tools: 'command', copyInTerminal: 'omp --fork {session}',
    // `omp login` has no counterpart: only `/logout` in its own program.
    signOut: false,
  },
  // Its shell ends a command after five minutes, if the model does not say otherwise.
  longestCall: 280_000,
  find, models: (environment) => models(environment), forgetModels, commands, open, ...outside,
};
