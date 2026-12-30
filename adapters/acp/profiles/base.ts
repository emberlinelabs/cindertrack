import type { Profile } from '../profile.ts';

/** What can be counted on with an agent nobody has tried here: little, until it has answered. `find` asks it. */
export const unknownYet: Omit<Profile, 'id' | 'label' | 'commands' | 'home'> = {
  abilities: {
    steer: false, resume: false, branch: false, cutBack: false, images: false, changeInChat: true, fold: false, nativeGoal: false,
    permissions: ['ask', 'free'], asks: ['permission', 'question', 'form'], ownHelpers: 'always-on', skills: 'as-text', tools: 'mcp', signOut: false,
  },
  mayProbe: true,
  modes: {},
  hands: false,
  outside: false,
  widens: [],
};
