import type { About } from '../contract.ts';
import { codexPlaces } from './places.ts';
import { install } from './server.ts';

export const about: About = {
  id: 'codex',
  label: 'Codex',
  meters: { week: '7d', short: '5h' },
  places: codexPlaces,
  install: { command: install },
  signIn: 'codex login',
};
