import path from 'node:path';
import type { Places, ServerPlace } from '../../places.ts';
import { commonForm } from '../../server-forms.ts';

/** The file our adapter passes on, word for word: over ACP DSH loads no server by itself. */
const servers = (folder: string): ServerPlace[] => [
  { file: path.join(folder, 'mcp.json'), format: 'json', at: ['mcpServers'], form: commonForm({ off: { field: 'disabled', value: true }, folder: false, fills: false }) },
];

export const dshPlaces: Places = {
  id: 'dsh',
  label: 'DSH',
  person({ home, environment }) {
    const folder = environment.DSH_HOME || path.join(home, '.dsh');
    const shared = environment.DSH_AGENTS_HOME || path.join(home, '.agents');
    return {
      instructions: [[path.join(folder, 'AGENTS.md')], [path.join(shared, 'AGENTS.md')]],
      newInstructions: path.join(folder, 'AGENTS.md'),
      skills: [path.join(folder, 'skills'), path.join(shared, 'skills')],
      servers: servers(folder),
    };
  },
  project: (folder) => ({
    // All of them are read; one with the same words as another counts once.
    instructions: ['AGENTS.md', 'CLAUDE.md', 'AGENTS.local.md', 'CLAUDE.local.md'].map((name) => [path.join(folder, name)]),
    newInstructions: path.join(folder, 'AGENTS.md'),
    skills: [path.join(folder, '.dsh/skills'), path.join(folder, '.agents/skills')],
    servers: servers(path.join(folder, '.dsh')),
    starts: {},
  }),
};
