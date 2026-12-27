import type { About } from '../contract.ts';
import { piPlaces } from './places.ts';

export const about: About = {
  id: 'pi',
  label: 'Pi',
  places: piPlaces,
  install: { command: 'curl -fsSL https://pi.dev/install.sh | sh', address: 'https://pi.dev' },
  signIn: 'pi auth login <provider>',
};
