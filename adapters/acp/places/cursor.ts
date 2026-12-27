import path from 'node:path';
import type { Places, Side } from '../../places.ts';
import { commonForm } from '../../server-forms.ts';

/** From its documents alone: the program was not at hand. It switches servers in its own window, not in this file. */
const form = commonForm({ type: true, off: null, streams: ['sse'], folder: false, variable: [/\$\{env:(\w+)\}/g, '${env:$1}'] });
const inFolder = (folder: string): Pick<Side, 'servers' | 'helpers'> => ({
  servers: [{ file: path.join(folder, 'mcp.json'), format: 'json', at: ['mcpServers'], form }],
  helpers: { folder: path.join(folder, 'agents'), format: 'md' },
});
const skills = (folder: string) => ['.cursor/skills', '.agents/skills', '.claude/skills', '.codex/skills'].map((name) => path.join(folder, name));

export const cursorPlaces: Places = {
  id: 'cursor',
  label: 'Cursor',
  person: ({ home }) => ({ ...inFolder(path.join(home, '.cursor')), instructions: [], skills: skills(home) }),
  project: (folder) => ({
    ...inFolder(path.join(folder, '.cursor')),
    instructions: [[path.join(folder, 'AGENTS.md')]],
    newInstructions: path.join(folder, 'AGENTS.md'),
    notes: [{ folder: path.join(folder, '.cursor/rules'), ending: '.mdc' }],
    skills: skills(folder),
    starts: { settings: [{ file: path.join(folder, '.cursor/hooks.json'), harmless: ['version'] }], code: [path.join(folder, '.cursor')] },
  }),
};
