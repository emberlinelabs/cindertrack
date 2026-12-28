import type { About } from '../contract.ts';
import { ompPlaces } from './places.ts';

export const about = {
  id: 'omp',
  label: 'OMP',
  places: ompPlaces,
  install: { command: 'curl -fsSL https://omp.sh/install | sh', address: 'https://omp.sh' },
  signIn: 'omp login',
  untried: true,
  note: 'OMP never asks before it reads a file, also outside the project. What its own settings allow it does without asking, whatever is chosen here.',
} satisfies About;
