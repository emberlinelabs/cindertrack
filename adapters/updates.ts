import type { AdapterId } from './contract.ts';

/** Where a newer version of each agent comes from. */
export interface Source {
  /** Its package in the public registry of npm, which also says what its newest version is. */
  npm?: string;
  /** Its own words for bringing itself up to date, when no package manager put it there. */
  own?: string[];
}

export const sources: Partial<Record<AdapterId, Source>> = {
  claude: { npm: '@anthropic-ai/claude-code', own: ['update'] },
  codex: { npm: '@openai/codex' },
  pi: { npm: '@earendil-works/pi-coding-agent', own: ['update', 'self'] },
  omp: { npm: '@oh-my-pi/pi-coding-agent', own: ['update'] },
  opencode: { npm: 'opencode-ai', own: ['upgrade'] },
  antigravity: { own: ['update'] },
  dsh: { npm: '@deepseek-ai/dsh' },
  cursor: { own: ['update'] },
};
