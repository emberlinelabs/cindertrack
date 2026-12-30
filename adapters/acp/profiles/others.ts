import { placesFrom, type PlainSide } from '../../places-from.ts';
import type { Profile, StartContext } from '../profile.ts';
import { unknownYet } from './base.ts';

/** Agents that speak the protocol by their public documents (read 2026-12-24). None was tried: each is asked what it can do before it is used. */

interface Few {
  id: string;
  label: string;
  command: readonly [string, ...string[]];
  home: string;
  installBy: string;
  signIn?: string;
  signInAway?: string;
  /** False: only its own program can (`/logout` in Gemini, Copilot and Droid, `/auth` in Qwen Code, `goose configure`), or nothing they tell of. */
  signOut: string | false;
  files: { person?: PlainSide; project?: PlainSide };
  /** What it is started with in the place of its own tools (`Abilities.handsOff`). */
  withoutHands?(context: StartContext): string[];
}

const profile = ({ id, label, command, home, installBy, signIn, signInAway, signOut, files, withoutHands }: Few): Profile => ({
  ...unknownYet, id, label, home, installBy, signIn, signInAway, untried: true,
  abilities: { ...unknownYet.abilities, signOut, ...(withoutHands && { handsOff: true }) },
  ...(withoutHands && { start: (context) => (context.start.handsOff ? { words: withoutHands(context) } : {}) }),
  places: placesFrom(id, label, files),
  commands: [command],
  // Not all say when their last word is out.
  tailMs: 300,
});

const agentsMd: PlainSide = { instructions: ['AGENTS.md'], skills: ['.agents/skills'] };

/**
 * Rules of Gemini CLI (https://geminicli.com/docs/reference/policy-engine): no tool but ours and those that touch no file. As those of an administrator they count more than all others;
 * they are left out where a company has its own, and then the same rules count as the person's.
 */
function policyOf({ start, write }: StartContext): string[] {
  const list = (names: string[]) => JSON.stringify(names);
  const file = write('hands-off.toml', `[[rule]]
toolName = "*"
decision = "deny"
priority = 900
denyMessage = "The project lies on another computer. Use the remote tools."

[[rule]]
toolName = ${list((start.tools?.names ?? []).map((name) => `mcp_cindertrack_${name}`))}
decision = "allow"
priority = 999

[[rule]]
toolName = ${list(['google_web_search', 'ask_user', 'write_todos'])}
decision = "allow"
priority = 999
`);
  // Without trust in the folder, which is an empty one of ours, it would load no server.
  return ['--skip-trust', '--admin-policy', file, '--policy', file, '--allowed-mcp-server-names', 'cindertrack', '--extensions', 'none'];
}

const few: Few[] = [
  {
    id: 'gemini', label: 'Gemini CLI',
    command: ['gemini', '--acp'], home: 'https://geminicli.com/docs/get-started/installation/', installBy: 'npm install -g @google/gemini-cli', signIn: 'gemini', signOut: false,
    files: { person: { instructions: ['~/.gemini/GEMINI.md'], skills: ['~/.gemini/skills', '~/.agents/skills'] }, project: { starts: ['.gemini'], instructions: ['GEMINI.md'], skills: ['.gemini/skills', '.agents/skills'] } },
    withoutHands: policyOf,
  },
  {
    id: 'qwen', label: 'Qwen Code',
    command: ['qwen', '--acp'], home: 'https://qwenlm.github.io/qwen-code-docs/en/users/quickstart/', installBy: 'npm install -g @qwen-code/qwen-code', signIn: 'qwen', signOut: false,
    files: { person: { instructions: ['~/.qwen/QWEN.md'], skills: ['~/.qwen/skills'] }, project: { starts: ['.qwen'], instructions: ['QWEN.md'], skills: ['.qwen/skills'] } },
  },
  {
    id: 'copilot', label: 'GitHub Copilot',
    command: ['copilot', '--acp', '--stdio'], home: 'https://docs.github.com/en/copilot/how-tos/copilot-cli', installBy: 'npm install -g @github/copilot', signIn: 'copilot login', signInAway: 'copilot login --device-code', signOut: false,
    files: { person: { skills: ['~/.copilot/skills', '~/.agents/skills'] }, project: { starts: ['.copilot', '.github/hooks', '.github/copilot', '.github/skills', '.github/agents', '.agents/skills', '.mcp.json', '.vscode/mcp.json'], instructions: ['AGENTS.md', '.github/copilot-instructions.md'], skills: ['.github/skills', '.agents/skills'] } },
  },
  {
    id: 'goose', label: 'Goose',
    command: ['goose', 'acp'], home: 'https://goose-docs.ai/docs/getting-started/installation', installBy: 'curl -fsSL https://github.com/aaif-goose/goose/releases/download/stable/download_cli.sh | bash', signIn: 'goose configure', signOut: false,
    files: { person: { skills: ['~/.agents/skills'] }, project: { starts: ['.goose'], instructions: ['AGENTS.md', '.goosehints'], skills: ['.agents/skills'] } },
  },
  {
    id: 'crush', label: 'Crush',
    command: ['crush', 'acp'], home: 'https://github.com/charmbracelet/crush', installBy: 'npm install -g @charmland/crush', signIn: 'crush login', signOut: 'crush logout',
    files: { person: { skills: ['~/.config/crush/skills', '~/.config/agents/skills', '~/.agents/skills'] }, project: { ...agentsMd, starts: ['.crush', '.crush.json', 'crush.json'] } },
  },
  {
    id: 'kilo', label: 'Kilo',
    command: ['kilo', 'acp'], home: 'https://kilo.ai/docs/code-with-ai/platforms/cli', installBy: 'npm install -g @kilocode/cli', signIn: 'kilo auth login', signOut: 'kilo auth logout',
    files: { project: { ...agentsMd, starts: ['.kilo', '.kilocode', '.opencode', 'kilo.json', 'kilo.jsonc', 'opencode.json', 'opencode.jsonc'] } },
  },
  {
    id: 'kimi', label: 'Kimi Code',
    command: ['kimi', 'acp'], home: 'https://moonshotai.github.io/kimi-code/en/guides/getting-started', installBy: 'curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash', signIn: 'kimi login', signOut: false,
    files: { person: { instructions: ['~/.kimi-code/AGENTS.md'], skills: ['~/.kimi-code/skills', '~/.agents/skills'] }, project: { ...agentsMd, skills: ['.kimi-code/skills', '.agents/skills'], starts: ['.kimi-code', '.kimi'] } },
  },
  {
    id: 'droid', label: 'Droid',
    command: ['droid', 'exec', '-o', 'acp'], home: 'https://docs.factory.com/docs/droid-cli/quickstart', installBy: 'curl -fsSL https://app.factory.ai/cli | sh', signIn: 'droid', signOut: false,
    files: { person: { instructions: ['~/.factory/AGENTS.md'], skills: ['~/.factory/skills'] }, project: { starts: ['.factory'], instructions: ['AGENTS.md'], skills: ['.factory/skills', '.agents/skills'] } },
  },
  {
    id: 'cline', label: 'Cline',
    command: ['cline', '--acp'], home: 'https://docs.cline.bot/cli/cli-reference', installBy: 'npm install -g cline', signIn: 'cline auth', signOut: false,
    files: { person: { skills: ['~/.cline/skills'] }, project: { starts: ['.cline', '.clinerules'], skills: ['.cline/skills'] } },
  },
];
export const others: readonly Profile[] = few.map(profile);
