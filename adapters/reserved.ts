import type { AdapterId } from './contract.ts';

/** What nobody may lay over the core's own: names of the environment, and words of an agent's command line. */

/** Where programs, their settings and the shell of a person are found; and what a session of Claude leaves to the programs it starts. */
const names = new Set([
  'PATH', 'HOME', 'SHELL', 'CLAUDECODE', 'CLAUDE_CODE_TMPDIR', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_AGENT_SDK_CLIENT_APP', 'CLAUDE_CODE_STARTUP_FAILURE_RESULTS',
  'CLAUDE_CODE_SSE_PORT', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_REMOTE_SESSION_ID', 'CLAUDE_CODE_SESSION_ACCESS_TOKEN',
]);
/** Agents that get no key unless the person has said, by `word`, that one may pay in place of their plan. All others get what stands in the environment. */
const keysApart: Partial<Record<AdapterId, { word: string; keys: readonly string[] }>> = {
  claude: { word: 'CINDERTRACK_CLAUDE_USE_KEY', keys: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'] },
};
export const keysApartOf = (agent: string) => (Object.hasOwn(keysApart, agent) ? keysApart[agent as AdapterId] : undefined);
export const isReservedName = (name: string, agent: AdapterId | null): boolean =>
  names.has(name) || (name.startsWith('CINDERTRACK_') && !(agent !== null && name === keysApartOf(agent)?.word));

/** With one of these an agent may bill a key in place of the person's plan. */
const paying = new Set(['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'CURSOR_API_KEY', 'XAI_API_KEY', 'DEEPSEEK_API_KEY']);
export const isPaying = (name: string): boolean => paying.has(name);

const everywhere = ['--dangerously-skip-permissions', '--allow-dangerously-skip-permissions', '--dangerously-bypass-approvals-and-sandbox', '--yolo'];
const words: Partial<Record<AdapterId, string[]>> = {
  claude: [
    '-p', '--print', '-c', '--continue', '-r', '--resume', '--fork-session', '--session-id', '--from-pr', '--teleport', '--model', '--effort', '--permission-mode', '--permission-prompt-tool',
    '--permission-prompts', '--settings', '--mcp-config', '--allowed-tools', '--allowedTools', '--disallowed-tools', '--disallowedTools', '--input-format', '--output-format', '--json-schema',
    '-w', '--worktree', '--tmux', '--bg', '--cloud', '--desktop', '--no-session-persistence', '-h', '--help', '-v', '--version',
  ],
  pi: [
    '--mode', '-p', '--print', '-c', '--continue', '-r', '--resume', '--session', '--session-id', '--session-dir', '--fork', '--no-session', '--model', '--thinking', '--append-system-prompt',
    '-a', '--approve', '--export', '--list-models', '-h', '--help', '-v', '--version',
  ],
  omp: [
    '--mode', '-p', '--print', '-c', '--continue', '-r', '--resume', '--session', '--session-id', '--session-dir', '--restore', '--fork', '--from-claude', '--from-codex', '--from-agy', '--no-session',
    '--model', '--thinking', '--append-system-prompt', '--approval-mode', '--auto-approve', '--plan-yolo', '--no-ui', '--cwd', '--profile', '--alias', '--export', '-h', '--help', '-v', '--version',
  ],
  dsh: ['--profile', '--patch', '--resume', '--help', '--version'],
};
/** They stand before `app-server`, where any other word would be taken for something to do. */
const codexTakes = ['-c', '--config', '--enable', '--disable', '-p', '--profile'];

/** The first word that cannot be added, and null when all can. */
export function reservedWord(agent: AdapterId, args: string[]): string | null {
  const flags = args.map((arg) => arg.split('=')[0]!);
  if (agent === 'codex') return args.find((arg, index) => !codexTakes.includes(flags[index]!) && (index === 0 || !codexTakes.includes(args[index - 1]!) || arg.startsWith('-'))) ?? null;
  return flags.find((flag) => everywhere.includes(flag) || words[agent]?.includes(flag)) ?? null;
}
