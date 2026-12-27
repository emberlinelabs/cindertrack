import type { About } from '../contract.ts';
import { claudePlaces } from './places.ts';

export const about: About = {
  id: 'claude',
  label: 'Claude',
  // Measured by the owner on 2026-12-23 (`core/goals/budget.ts` says how).
  meters: { week: 'seven_day', short: 'five_hour', worth: { tokens: 160_000_000, models: { opus: 1, sonnet: 1 } } },
  places: claudePlaces,
  install: { command: 'curl -fsSL https://claude.ai/install.sh | bash', address: 'https://code.claude.com/docs/en/setup' },
  signIn: 'claude auth login',
  judgesProofs: true,
};
