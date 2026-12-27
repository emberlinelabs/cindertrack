import path from 'node:path';
import type { Places, Side } from '../../places.ts';
import { commonForm } from '../../server-forms.ts';
import { lookFor } from '../programs.ts';

const form = commonForm({ address: 'serverUrl', off: { field: 'disabled', value: true } });
/** As its maker describes them: https://antigravity.google/docs/hooks */
const events = [...['PreToolUse', 'PostToolUse'].map((name) => ({ name, matches: true })), ...['SessionStart', 'PreInvocation', 'PostInvocation', 'Stop'].map((name) => ({ name, matches: false }))];
const inFolder = (folder: string): Pick<Side, 'servers' | 'helpers' | 'notes' | 'hooks'> => ({
  hooks: { isNamed: true, files: [{ file: path.join(folder, 'hooks.json'), format: 'json' }], events, allOff: [] },
  servers: [{ file: path.join(folder, 'mcp_config.json'), format: 'json', at: ['mcpServers'], form }],
  helpers: { folder: path.join(folder, 'agents'), format: 'md' },
  notes: [{ folder: path.join(folder, 'rules'), ending: '.md' }],
});

/** Antigravity reads every one of its instruction files, not the first that is there. */
export const antigravityPlaces: Places = {
  id: 'antigravity',
  label: 'Antigravity',
  person({ home }) {
    const folder = path.join(home, '.gemini/config');
    return {
      ...inFolder(folder),
      instructions: ['GEMINI.md', 'AGENTS.md', 'config/AGENTS.md', 'config/GEMINI.md'].map((name) => [path.join(home, '.gemini', name)]),
      newInstructions: path.join(home, '.gemini/GEMINI.md'),
      skills: [path.join(folder, 'skills'), path.join(home, '.agents/skills')],
      plugins: {
        kind: 'command',
        program: (environment) => lookFor('agy', environment),
        list: ['plugin', 'list', '--json'],
        read: ({ name, version, enabled, path: folderOf }) =>
          typeof name !== 'string'
            ? null
            : { id: name, name, version: typeof version === 'string' ? version : null, on: typeof enabled === 'boolean' ? enabled : null, folder: typeof folderOf === 'string' ? folderOf : null, scope: null },
        turn: ({ id }, on) => ['plugin', on ? 'enable' : 'disable', id],
      },
    };
  },
  project: (folder) => ({
    ...inFolder(path.join(folder, '.agents')),
    instructions: ['AGENTS.md', 'GEMINI.md', '.agents/AGENTS.md', '.agents/GEMINI.md'].map((name) => [path.join(folder, name)]),
    newInstructions: path.join(folder, 'AGENTS.md'),
    skills: [path.join(folder, '.agents/skills')],
    starts: { settings: [{ file: path.join(folder, '.agents/hooks.json') }], code: [path.join(folder, '.agents')] },
  }),
};
