import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

import type { Places } from '../../places.ts';
import { homeOf } from '../profiles/hermes-past.ts';

/** Its skills lie in folders by their matter, and some beside them. */
function skillsIn(folder: string): string[] {
  try {
    const inside = readdirSync(folder, { withFileTypes: true }).filter((one) => one.isDirectory() && !existsSync(path.join(folder, one.name, 'SKILL.md')));
    return [folder, ...inside.map(({ name }) => path.join(folder, name))];
  } catch {
    return [folder];
  }
}

/** Its tool servers stand in a file of YAML, which is neither read nor written here: `hermes mcp` does that. */
export const hermesPlaces: Places = {
  id: 'hermes',
  label: 'Hermes',
  person({ home, environment }) {
    const folder = homeOf({ HOME: home, HERMES_HOME: environment.HERMES_HOME });
    return { instructions: [[path.join(folder, 'SOUL.md')]], newInstructions: path.join(folder, 'SOUL.md'), skills: skillsIn(path.join(folder, 'skills')), servers: [] };
  },
  // Nothing in a project starts by itself: its skills count only once the person has run `hermes skills trust`.
  project: (folder) => ({
    instructions: [['.hermes.md', 'HERMES.md', 'AGENTS.override.md', 'AGENTS.md', 'CLAUDE.md'].map((name) => path.join(folder, name))],
    newInstructions: path.join(folder, 'AGENTS.md'), skills: [], servers: [],
  }),
};
