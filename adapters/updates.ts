import type { AdapterId } from './contract.ts';

/** Where a newer version of an agent comes from. */
export interface Source {
  /** Its package in the public registry of npm, which also says what its newest version is. */
  npm?: string;
  /** Its repository, whose newest release says the version where npm has no package of it. */
  github?: string;
  /** Its own words for bringing itself up to date, when no package manager put it there. */
  own?: string[];
}

// Google and Cursor tell the newest version of theirs nowhere in public, and Aider is in the registry of Python alone.
const sources: Partial<Record<AdapterId, Source & { /** Below this major version it came from elsewhere, and goes on doing so. */ since?: { major: number; before: Source } }>> = {
  // shortcut: who set Claude to its `stable` channel is held against the latest all the same, read `autoUpdatesChannel` when somebody misses it.
  claude: { npm: '@anthropic-ai/claude-code', own: ['update'] },
  codex: { npm: '@openai/codex' },
  pi: { npm: '@earendil-works/pi-coding-agent', own: ['update', 'self'] },
  omp: { npm: '@oh-my-pi/pi-coding-agent', own: ['update'] },
  opencode: { npm: '@opencode/cli', own: ['upgrade'], since: { major: 2, before: { npm: 'opencode-ai', own: ['upgrade'] } } },
  antigravity: { own: ['update'] },
  dsh: { npm: '@deepseek-ai/dsh' },
  cursor: { own: ['update'] },
  grok: { npm: '@xai-official/grok', own: ['update'] },
  hermes: { github: 'NousResearch/hermes-agent', own: ['update'] },
  gemini: { npm: '@google/gemini-cli' },
  qwen: { npm: '@qwen-code/qwen-code' },
  copilot: { npm: '@github/copilot', own: ['update'] },
  goose: { github: 'aaif-goose/goose', own: ['update'] },
  crush: { npm: '@charmland/crush' },
  kilo: { npm: '@kilocode/cli', own: ['upgrade'] },
  // The one before it was written in Python, and nothing newer of it comes out.
  kimi: { npm: '@moonshot-ai/kimi-code', own: ['update', '--yes'], since: { major: 2, before: {} } },
  droid: { npm: 'droid' },
  cline: { npm: 'cline' },
  amp: { npm: '@ampcode/cli', own: ['update'] },
  continue: { npm: '@continuedev/cli' },
};

export function sourceOf(id: AdapterId, version: string | null): Source | undefined {
  const source = sources[id];
  return source?.since && version && Number.parseInt(version, 10) < source.since.major ? source.since.before : source;
}
