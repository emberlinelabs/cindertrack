import path from 'node:path';
import type { Json, Places, PluginActs, PluginPlace, SettingsFile, Side, Switch } from '../places.ts';
import { commonForm, isFields } from '../server-forms.ts';
import { agentFolderOf } from './find.ts';

const form = commonForm({ off: { field: 'enabled', value: false } });
const kinds = ['extensions', 'skills', 'prompts', 'themes'];
const isEmpty = (row: unknown) => isFields(row) && kinds.every((kind) => Array.isArray(row[kind]) && row[kind].length === 0);

const skillsIn = (settings: SettingsFile): Switch => ({
  ...settings,
  at: ['skills'],
  kind: 'rows',
  row: (skill, on) => `${on ? '+' : '-'}${skill.path}`,
  says(row, skill) {
    if (typeof row !== 'string' || !/^[+-]/.test(row)) return null;
    // Without a beginning a path counts from the folder of the settings.
    const given = path.resolve(path.dirname(settings.file), row.slice(1)).replace(/\/SKILL\.md$/, '');
    return given === skill.path ? row.startsWith('+') : null;
  },
});
/** A package is off when nothing of it is loaded. One with a choice of its own is not touched. */
const packages = (settings: SettingsFile): PluginPlace => ({
  ...settings,
  kind: 'settings',
  at: ['packages'],
  read(_, row) {
    const source = isFields(row) ? row.source : row;
    if (typeof source !== 'string') return null;
    return { id: source, name: source.replace(/^npm:/, '').replace(/^.*\/node_modules\//, ''), version: null, on: !isEmpty(row), folder: null, scope: null };
  },
  turn(row, on) {
    if (!on && typeof row === 'string') return { source: row, ...Object.fromEntries(kinds.map((kind) => [kind, [] as Json[]])) };
    return on && isEmpty(row) && isFields(row) ? String(row.source) : null;
  },
});

const inFolder = (folder: string): Pick<Side, 'servers' | 'skillSwitches' | 'plugins'> => {
  const settings: SettingsFile = { file: path.join(folder, 'settings.json'), format: 'json' };
  return {
    servers: [{ file: path.join(folder, 'mcp.json'), format: 'json', at: ['mcpServers'], form }],
    skillSwitches: { read: [skillsIn(settings)], write: skillsIn(settings) },
    plugins: packages(settings),
  };
};
/** `here`: into the settings of the project. */
const packageActs = (here: string[] = []): PluginActs => ({
  program: 'pi', example: 'npm:@scope/name',
  add: (name) => ['install', name, ...here],
  update: ({ id }) => ['update', '--extension', id],
  remove: ({ id }) => ['remove', id, ...here],
});
const instructionsIn = (folder: string) => ({
  instructions: [['AGENTS.override.md', 'AGENTS.md', 'CLAUDE.md'].map((name) => path.join(folder, name))],
  newInstructions: path.join(folder, 'AGENTS.md'),
});

export const piPlaces: Places = {
  id: 'pi',
  label: 'Pi',
  person({ home, environment }) {
    const folder = agentFolderOf({ ...environment, HOME: home });
    return { ...inFolder(folder), ...instructionsIn(folder), skills: [path.join(folder, 'skills'), path.join(home, '.agents/skills')], pluginActs: packageActs() };
  },
  project: (folder) => ({
    ...inFolder(path.join(folder, '.pi')),
    pluginActs: packageActs(['-l']),
    ...instructionsIn(folder),
    skills: [path.join(folder, '.pi/skills'), path.join(folder, '.agents/skills')],
    starts: { settings: [{ file: path.join(folder, '.pi/settings.json'), harmless: ['theme', 'defaultModel', 'defaultProvider', 'defaultThinkingLevel'] }], code: [path.join(folder, '.pi')] },
  }),
};
