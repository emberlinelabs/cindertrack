import path from 'node:path';
import { commonEvents, type HookPlace, type Places, type PluginPlace, type SettingsFile, type Side, type Switch } from '../places.ts';
import { codexForm, isFields } from '../server-forms.ts';
import { wordsFor } from './account.ts';
import { codexIn } from './server.ts';

/** Codex takes the whole path of the file, not of the folder. */
const skillsIn = (settings: SettingsFile): Switch => ({
  ...settings,
  at: ['skills', 'config'],
  kind: 'rows',
  row: (skill, on) => ({ path: path.join(skill.path, 'SKILL.md'), enabled: on }),
  says: (row, skill) =>
    isFields(row) && typeof row.enabled === 'boolean' && (row.path === path.join(skill.path, 'SKILL.md') || (row.path === undefined && row.name === skill.name)) ? row.enabled : null,
});
const plugins = (settings: SettingsFile): PluginPlace => ({
  ...settings,
  kind: 'settings',
  at: ['plugins'],
  read: (id, row) => (id === '_default' || !isFields(row) ? null : { id, name: id.split('@')[0]!, version: null, on: row.enabled !== false, folder: null, scope: null }),
  turn: (row, on) => ({ ...(row as Record<string, never>), enabled: on }),
});

function sideOf(folder: string, instructions: [string, string], skills: string[], settings: SettingsFile, inSettings: SettingsFile): Side {
  return {
    instructions: [instructions],
    newInstructions: instructions[1],
    skills,
    skillSwitches: { read: [skillsIn(inSettings)], write: skillsIn(inSettings) },
    helpers: { folder: path.join(folder, 'agents'), format: 'toml' },
    servers: [{ ...settings, at: ['mcp_servers'], form: codexForm }],
    plugins: plugins(settings),
  };
}

const hooksIn = (folder: string, settings: SettingsFile): HookPlace => ({
  files: [{ file: path.join(folder, 'hooks.json'), format: 'json' }, settings],
  events: [...commonEvents, { name: 'Interrupt', matches: false }],
  allOff: ['hooks', 'codex_hooks'].map((name) => ({ ...settings, at: ['features', name], value: false })),
  asksWith: '/hooks',
});

export const codexPlaces: Places = {
  id: 'codex',
  label: 'Codex',
  person({ home, environment }) {
    const folder = environment.CODEX_HOME || path.join(home, '.codex');
    const settings: SettingsFile = { file: path.join(folder, 'config.toml'), format: 'toml' };
    return {
      ...sideOf(folder, [path.join(folder, 'AGENTS.override.md'), path.join(folder, 'AGENTS.md')], [path.join(home, '.agents/skills'), path.join(folder, 'skills')], settings, settings),
      profiles: { folder, ending: '.config.toml' },
      hooks: hooksIn(folder, settings),
      habits: { file: settings, summary: { at: ['model_reasoning_summary'], names: ['concise', 'detailed', 'none'] } },
      cloud: {
        program: codexIn,
        begin: ({ environment: to, task }, given) => [...wordsFor(given), 'exec', '--cloud', '--json', '--skip-git-repo-check', '--env', to, '--', task],
        // The thread is there before the task is sent to it.
        begunIn: (printed) => (printed.includes('"type":"turn.started"') && /"type":"thread\.started","thread_id":"([\w-]+)"/.exec(printed)?.[1]) || null,
        // Beside its events, one of JSON a line, it says some things in words.
        troubleIn: (printed) => [...new Set(printed.split('\n').flatMap((line) => {
          if (!line.startsWith('{')) return [line];
          try {
            const { message, error } = JSON.parse(line);
            return [message ?? error?.message].filter((one) => typeof one === 'string');
          } catch {
            return [line];
          }
        }))].join('\n') || printed,
      },
      pluginActs: {
        program: 'codex', example: 'name@marketplace',
        add: (name) => ['plugin', 'add', name],
        // Codex refreshes a marketplace, not one plugin of it.
        update: ({ id }) => ['plugin', 'marketplace', 'upgrade', ...id.split('@').slice(1)],
        remove: ({ id }) => ['plugin', 'remove', id],
        source: { example: 'owner/repo', add: (address) => ['plugin', 'marketplace', 'add', address] },
      },
    };
  },
  project(folder, { home, environment }) {
    const at = (name: string) => path.join(folder, name);
    const settings: SettingsFile = { file: at('.codex/config.toml'), format: 'toml' };
    // The path of a skill is one of this computer, so it does not belong into a file of the project.
    const person: SettingsFile = { file: path.join(environment.CODEX_HOME || path.join(home, '.codex'), 'config.toml'), format: 'toml' };
    const side = sideOf(at('.codex'), [at('AGENTS.override.md'), at('AGENTS.md')], [at('.agents/skills'), at('.codex/skills')], settings, person);
    return { ...side, hooks: hooksIn(at('.codex'), settings), starts: { settings: [{ file: at('.codex/hooks.json') }], code: [at('.codex')] } };
  },
};
