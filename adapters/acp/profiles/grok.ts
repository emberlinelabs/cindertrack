import type { Profile } from '../profile.ts';
import { unknownYet } from './base.ts';
import { grokPlaces } from '../places/grok.ts';

/** Not tried: the program was not at hand. Only its command and that words can come after the answer to a prompt are known. */
export const grok: Profile = {
  ...unknownYet,
  id: 'grok',
  label: 'Grok',
  places: grokPlaces,
  untried: true,
  commands: [['grok', 'agent', 'stdio']],
  home: 'https://docs.x.ai',
  installBy: 'curl -fsSL https://x.ai/cli/unified/install.sh | bash',
  signIn: 'grok login',
  signInAway: 'grok login --device-auth',
  abilities: { ...unknownYet.abilities, signOut: 'grok logout' },
  tailMs: 300,
};
