import path from 'node:path';
import { harmless } from '../../claude/harmless.ts';
import type { Places, SettingsFile, Side, Switch } from '../../places.ts';
import { commonForm } from '../../server-forms.ts';

/** By `copilot help` of 1.0.129. It does not say whether a value in a server's entry may name a variable, so none is written. */
const form = commonForm({ type: true, off: null, streams: ['sse'], fills: false });
const serversIn = (file: string) => ({ file, format: 'json' as const, at: ['mcpServers'], form });
const inIt = (folder: string) => (...names: string[]) => names.map((name) => path.join(folder, name));
/** A list of names that are off, in the person's settings. */
const offIn = (settings: SettingsFile, list: string): Switch => ({ ...settings, at: [list], kind: 'rows', row: ({ name }, on) => (on ? null : name), says: (row, { name }) => (row === name ? false : null) });

const ownFolder = (home: string, environment: NodeJS.ProcessEnv) => environment.COPILOT_HOME || path.join(home, '.copilot');

export const copilotPlaces: Places = {
  id: 'copilot',
  label: 'GitHub Copilot',
  person({ home, environment }): Side {
    const folder = ownFolder(home, environment);
    const at = inIt(folder);
    const settings: SettingsFile = { file: path.join(folder, 'settings.json'), format: 'json' };
    return {
      instructions: [at('copilot-instructions.md')],
      newInstructions: path.join(folder, 'copilot-instructions.md'),
      notes: [{ folder: path.join(folder, 'instructions'), ending: '.instructions.md' }],
      // With a folder of its own it does not look for those of all agents.
      skills: [...at('skills'), ...(environment.COPILOT_HOME ? [] : [path.join(home, '.agents/skills')])],
      skillSwitches: { read: [offIn(settings, 'disabledSkills')], write: offIn(settings, 'disabledSkills') },
      helpers: { folder: path.join(folder, 'agents'), format: 'md' },
      servers: [{ ...serversIn(path.join(folder, 'mcp-config.json')), offList: offIn(settings, 'disabledMcpServers') }],
    };
  },
  project(folder, { home, environment }): Side {
    const at = inIt(folder);
    const settings: SettingsFile = { file: path.join(ownFolder(home, environment), 'settings.json'), format: 'json' };
    return {
      instructions: at('AGENTS.md', 'CLAUDE.md', '.github/copilot-instructions.md').map((file) => [file]),
      newInstructions: path.join(folder, 'AGENTS.md'),
      notes: [{ folder: path.join(folder, '.github/instructions'), ending: '.instructions.md' }, { folder: path.join(folder, '.claude/rules'), ending: '.md' }],
      skills: at('.github/skills', '.agents/skills', '.claude/skills'),
      skillSwitches: { read: [offIn(settings, 'disabledSkills')], write: offIn(settings, 'disabledSkills') },
      helpers: { folder: path.join(folder, '.github/agents'), format: 'md' },
      // The last one is not in its help: it stands in the program.
      servers: at('.mcp.json', '.github/mcp.json', '.copilot/mcp-config.json').map((file) => ({ ...serversIn(file), offList: offIn(settings, 'disabledMcpServers') })),
      starts: {
        // Of Claude's it takes the hooks and the plugins.
        settings: [...at('.github/copilot/settings.json', '.github/copilot/settings.local.json').map((file) => ({ file })), ...at('.claude/settings.json', '.claude/settings.local.json').map((file) => ({ file, harmless }))],
        code: at('.github/hooks', '.github/extensions', '.github/agents', '.github/skills', '.agents/skills', '.claude/agents', '.claude/skills', '.copilot'),
        texts: at('.claude/commands'),
      },
    };
  },
};
