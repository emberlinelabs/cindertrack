import path from 'node:path';
import type { Places, SettingsFile, Switch } from '../../places.ts';
import { commonForm } from '../../server-forms.ts';

/** From its documents alone: the program was not at hand. */
const form = commonForm({ off: { field: 'enabled', value: false }, streams: ['sse'] });
const settingsIn = (folder: string): SettingsFile => ({ file: path.join(folder, 'config.toml'), format: 'toml' });
const skillsIn = (settings: SettingsFile): Switch => ({
  ...settings,
  at: ['skills', 'disabled'],
  kind: 'rows',
  row: ({ name }, on) => (on ? null : name),
  says: (row, { name }) => (row === name ? false : null),
});
const helpersIn = (settings: SettingsFile): Switch => ({ ...settings, at: ['subagents', 'toggle'], kind: 'key', on: true, off: false });

function sideOf(folder: string, instructions: string[], skills: string[], person: SettingsFile) {
  return {
    instructions: instructions.map((file) => [file]),
    newInstructions: instructions[0],
    notes: [{ folder: path.join(folder, 'rules'), ending: '.md' }],
    skills: [path.join(folder, 'skills'), ...skills],
    // A project's own settings may say nothing about skills and helpers.
    skillSwitches: { read: [skillsIn(person)], write: skillsIn(person) },
    helpers: { folder: path.join(folder, 'agents'), format: 'md' as const, switches: { read: [helpersIn(person)], write: helpersIn(person) } },
    servers: [{ ...settingsIn(folder), at: ['mcp_servers'], form }],
  };
}

export const grokPlaces: Places = {
  id: 'grok',
  label: 'Grok',
  person({ home, environment }) {
    const folder = environment.GROK_HOME || path.join(home, '.grok');
    return sideOf(folder, [path.join(folder, 'AGENTS.md')], [path.join(home, '.agents/skills'), path.join(home, '.claude/skills')], settingsIn(folder));
  },
  project(folder, { home, environment }) {
    const at = (name: string) => path.join(folder, name);
    const side = sideOf(at('.grok'), ['AGENTS.md', 'CLAUDE.md', 'CLAUDE.local.md'].map(at), [at('.claude/skills')], settingsIn(environment.GROK_HOME || path.join(home, '.grok')));
    return { ...side, starts: { code: [at('.grok')] } };
  },
};
