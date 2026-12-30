import type { Adapter } from '../contract.ts';
import { withFence } from '../fence.ts';
import { about } from './about.ts';
import { find } from './find.ts';
import { commands, forgetModels, models } from './models.ts';
import { answerOnce } from './once.ts';
import { open, permissions } from './open.ts';
import { outside } from './outside.ts';

export const pi: Adapter = {
  ...about,
  abilities: {
    steer: true, takesBack: true, resume: true, branch: true, cutBack: true, images: true, changeInChat: true, fold: true, nativeGoal: false, handsOff: true,
    // Pi asks nothing by itself; `gate.ts` does. Dialogs of a person's own extensions arrive as questions.
    permissions: withFence(permissions, 'ours'), fence: 'ours', asks: ['permission', 'question'], ownHelpers: 'none', skills: 'per-chat', tools: 'command', copyInTerminal: 'pi --fork {session}', signOut: 'pi auth logout <provider>',
  },
  find, models: (environment) => models(environment), forgetModels, commands, answerOnce, open, ...outside,
};
