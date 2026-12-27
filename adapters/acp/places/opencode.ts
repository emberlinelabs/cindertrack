import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Places, ServerPlace, SettingsFile, Side, Switch } from '../../places.ts';
import { isFields, listForm } from '../../server-forms.ts';
import { meet } from '../profiles/opencode-rules.ts';

/** No regular expression: one with many "*", which a folder may bring along, would keep the whole server busy. */
const isMatch = (pattern: unknown, name: string) => typeof pattern === 'string' && meet(pattern, name);

/** Its rules run in order, and the last one that fits counts. A skill is called by the name of its folder. */
const skillsIn = (settings: SettingsFile): Switch => ({
  ...settings,
  at: ['permissions'],
  kind: 'rows',
  row: (skill, on) => ({ action: 'skill', resource: path.basename(skill.path), effect: on ? 'allow' : 'deny' }),
  says: (row, skill) => (isFields(row) && isMatch(row.action, 'skill') && isMatch(row.resource, path.basename(skill.path)) ? row.effect !== 'deny' : null),
});
/** Both files are read. Version 2 has its servers one level further down, and still reads those of version 1. */
const serversIn = (file: string): ServerPlace[] => [
  { file, format: 'json', at: ['mcp', 'servers'], form: listForm({ field: 'disabled', value: true }) },
  { file, format: 'json', at: ['mcp'], form: listForm({ field: 'enabled', value: false }) },
];

function inFolder(settings: string, folder: string): Pick<Side, 'servers' | 'skillSwitches' | 'rules' | 'helpers' | 'plugins'> {
  const names = ['opencode.json', 'opencode.jsonc'].map((name) => path.join(settings, name)) as [string, string];
  // The one the person has is written, not a second one beside it.
  if (!existsSync(names[0]) && existsSync(names[1])) names.reverse();
  const rules = names.map((file) => skillsIn({ file, format: 'json' })) as [Switch, Switch];
  return {
    servers: names.flatMap(serversIn),
    skillSwitches: { read: rules, write: rules[0] },
    rules: [{ file: names[0], format: 'json', kind: 'ordered', at: ['permissions'] }],
    helpers: { folder: path.join(folder, 'agents'), format: 'md', always: { mode: 'subagent' }, offField: 'disabled' },
    plugins: {
      file: names[0],
      format: 'json',
      kind: 'settings',
      at: ['plugins'],
      read(_, row) {
        const id = isFields(row) ? row.package : row;
        return typeof id === 'string' && !/^[-*]/.test(id) ? { id, name: id, version: null, on: null, folder: null, scope: null } : null;
      },
      // A plugin is switched off by an id that only the plugin itself knows.
      turn: () => null,
    },
  };
}

export const opencodePlaces: Places = {
  id: 'opencode',
  label: 'OpenCode',
  person({ home, environment }) {
    const folder = path.join(environment.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode');
    return {
      ...inFolder(folder, folder),
      instructions: [[path.join(folder, 'AGENTS.md'), path.join(home, '.claude/CLAUDE.md')]],
      newInstructions: path.join(folder, 'AGENTS.md'),
      skills: [path.join(folder, 'skills'), path.join(home, '.claude/skills'), path.join(home, '.agents/skills')],
      pluginActs: {
        program: 'opencode', example: 'opencode-plugin@latest',
        add: (name) => ['plugin', 'add', name],
        update: ({ id }) => ['plugin', 'update', id],
        remove: ({ id }) => ['plugin', 'remove', id],
      },
    };
  },
  project: (folder) => ({
    ...inFolder(folder, path.join(folder, '.opencode')),
    instructions: [[path.join(folder, 'AGENTS.md'), path.join(folder, 'CLAUDE.md')]],
    newInstructions: path.join(folder, 'AGENTS.md'),
    skills: ['.opencode/skills', '.claude/skills', '.agents/skills'].map((name) => path.join(folder, name)),
    starts: {
      settings: ['opencode.json', 'opencode.jsonc'].map((name) => ({ file: path.join(folder, name), harmless: ['$schema', 'model', 'small_model', 'theme', 'username', 'instructions'] })),
      code: [path.join(folder, '.opencode')],
    },
  }),
};
