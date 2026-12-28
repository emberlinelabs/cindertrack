import path from 'node:path';

import type { Places, ServerPlace } from '../places.ts';
import { commonForm } from '../server-forms.ts';
import { agentFolderOf } from './folders.ts';

const servers = (folder: string): ServerPlace[] => [
  { file: path.join(folder, 'mcp.json'), format: 'json', at: ['mcpServers'], form: commonForm({ type: true, off: { field: 'enabled', value: false }, streams: ['sse'] }) },
];

export const ompPlaces: Places = {
  id: 'omp',
  label: 'OMP',
  person({ home, environment }) {
    const folder = agentFolderOf({ ...environment, HOME: home });
    return {
      instructions: [[path.join(folder, 'AGENTS.md')]], newInstructions: path.join(folder, 'AGENTS.md'),
      skills: [path.join(folder, 'skills'), path.join(home, '.agents/skills')], servers: servers(folder),
    };
  },
  project(folder) {
    const inIt = (...names: string[]) => names.map((name) => path.join(folder, name));
    return {
      // All of them are read.
      instructions: inIt('AGENTS.md', 'CLAUDE.md', '.omp/AGENTS.md').map((file) => [file]), newInstructions: path.join(folder, 'AGENTS.md'),
      skills: inIt('.omp/skills', '.agents/skills', '.claude/skills', '.codex/skills', '.opencode/skills'),
      servers: servers(path.join(folder, '.omp')),
      // It takes the tool servers of other agents too.
      starts: { code: inIt('.omp', 'mcp.json', '.mcp.json', '.claude/mcp.json', '.claude/.mcp.json', '.codex/config.toml', 'opencode.json', 'opencode.jsonc', '.opencode'), texts: inIt('.claude/commands') },
    };
  },
};
