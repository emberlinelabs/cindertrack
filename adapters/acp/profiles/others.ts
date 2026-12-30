import { placesFrom, type PlainSide } from '../../places-from.ts';
import type { Profile } from '../profile.ts';
import { unknownYet } from './base.ts';

/** Agents that speak the protocol by their public documents (read 2026-12-24). None was tried: each is asked what it can do before it is used. */

interface Few {
  id: string;
  label: string;
  command: readonly [string, ...string[]];
  home: string;
  signIn?: string;
  /** False: only its own program can (`/logout` in Gemini, Copilot and Droid, `/auth` in Qwen Code, `goose configure`), or nothing they tell of. */
  signOut: string | false;
  files: { person?: PlainSide; project?: PlainSide };
}

const profile = ({ id, label, command, home, signIn, signOut, files }: Few): Profile => ({
  ...unknownYet, id, label, home, signIn, untried: true,
  abilities: { ...unknownYet.abilities, signOut },
  places: placesFrom(id, label, files),
  commands: [command],
  // Not all say when their last word is out.
  tailMs: 300,
});

const agentsMd: PlainSide = { instructions: ['AGENTS.md'], skills: ['.agents/skills'] };

const few: Few[] = [
  {
    id: 'gemini', label: 'Gemini CLI',
    command: ['gemini', '--acp'], home: 'https://geminicli.com/docs/get-started/installation/', signIn: 'gemini', signOut: false,
    files: { person: { instructions: ['~/.gemini/GEMINI.md'], skills: ['~/.gemini/skills', '~/.agents/skills'] }, project: { starts: ['.gemini'], instructions: ['GEMINI.md'], skills: ['.gemini/skills', '.agents/skills'] } },
  },
  {
    id: 'qwen', label: 'Qwen Code',
    command: ['qwen', '--acp'], home: 'https://qwenlm.github.io/qwen-code-docs/en/users/quickstart/', signIn: 'qwen', signOut: false,
    files: { person: { instructions: ['~/.qwen/QWEN.md'], skills: ['~/.qwen/skills'] }, project: { starts: ['.qwen'], instructions: ['QWEN.md'], skills: ['.qwen/skills'] } },
  },
  {
    id: 'copilot', label: 'GitHub Copilot',
    command: ['copilot', '--acp', '--stdio'], home: 'https://docs.github.com/en/copilot/how-tos/copilot-cli', signIn: 'copilot login', signOut: false,
    files: { person: { skills: ['~/.copilot/skills', '~/.agents/skills'] }, project: { starts: ['.copilot', '.github/hooks', '.github/copilot', '.github/skills', '.github/agents', '.agents/skills', '.mcp.json', '.vscode/mcp.json'], instructions: ['AGENTS.md', '.github/copilot-instructions.md'], skills: ['.github/skills', '.agents/skills'] } },
  },
  {
    id: 'goose', label: 'Goose',
    command: ['goose', 'acp'], home: 'https://goose-docs.ai/docs/getting-started/installation', signIn: 'goose configure', signOut: false,
    files: { person: { skills: ['~/.agents/skills'] }, project: { starts: ['.goose'], instructions: ['AGENTS.md', '.goosehints'], skills: ['.agents/skills'] } },
  },
  {
    id: 'crush', label: 'Crush',
    command: ['crush', 'acp'], home: 'https://github.com/charmbracelet/crush', signIn: 'crush login', signOut: 'crush logout',
    files: { person: { skills: ['~/.config/crush/skills', '~/.config/agents/skills', '~/.agents/skills'] }, project: { ...agentsMd, starts: ['.crush', '.crush.json', 'crush.json'] } },
  },
  {
    id: 'kilo', label: 'Kilo',
    command: ['kilo', 'acp'], home: 'https://kilo.ai/docs/code-with-ai/platforms/cli', signIn: 'kilo auth login', signOut: 'kilo auth logout',
    files: { project: { ...agentsMd, starts: ['.kilo', '.kilocode', '.opencode', 'kilo.json', 'kilo.jsonc', 'opencode.json', 'opencode.jsonc'] } },
  },
  {
    id: 'kimi', label: 'Kimi CLI',
    command: ['kimi', 'acp'], home: 'https://moonshotai.github.io/kimi-cli/en/guides/getting-started.html', signIn: 'kimi login', signOut: 'kimi logout',
    files: { person: { skills: ['~/.kimi/skills', '~/.config/agents/skills', '~/.agents/skills'] }, project: { ...agentsMd, starts: ['.kimi'] } },
  },
  {
    id: 'droid', label: 'Droid',
    command: ['droid', 'exec', '-o', 'acp'], home: 'https://docs.factory.com/docs/droid-cli/quickstart', signIn: 'droid', signOut: false,
    files: { person: { instructions: ['~/.factory/AGENTS.md'], skills: ['~/.factory/skills'] }, project: { starts: ['.factory'], instructions: ['AGENTS.md'], skills: ['.factory/skills', '.agents/skills'] } },
  },
  {
    id: 'cline', label: 'Cline',
    command: ['cline', '--acp'], home: 'https://docs.cline.bot/cli/cli-reference', signIn: 'cline auth', signOut: false,
    files: { person: { skills: ['~/.cline/skills'] }, project: { starts: ['.cline', '.clinerules'], skills: ['.cline/skills'] } },
  },
];
export const others: readonly Profile[] = few.map(profile);
