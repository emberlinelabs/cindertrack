import path from 'node:path';
import { commonEvents, type HookPlace, type Places, type RulePlace, type ServerPlace, type Switch, type Where } from '../places.ts';
import { commonForm } from '../server-forms.ts';
import { environmentFor } from './environment.ts';
import { programOf } from './find.ts';

const form = commonForm({ type: true, off: null, streams: ['sse', 'ws'], folder: false });
const own = ({ home, environment }: Where) => environment.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
/** It lies beside the folder, unless the folder was moved. */
const state = ({ home, environment }: Where) => path.join(environment.CLAUDE_CONFIG_DIR || home, '.claude.json');

const skillsIn = (file: string): Switch => ({ file, format: 'json', at: ['skillOverrides'], kind: 'key', on: 'on', off: 'off' });
const helpersIn = (file: string): Switch => ({
  file,
  format: 'json',
  at: ['permissions', 'deny'],
  kind: 'rows',
  row: ({ name }, on) => (on ? null : `Agent(${name})`),
  says: (row, { name }) => (row === `Agent(${name})` || row === 'Agent' ? false : null),
});
export const settingsOf = (folder: string) => [path.join(folder, '.claude/settings.local.json'), path.join(folder, '.claude/settings.json')];
/** A server is switched off for one project at a time, by a list of names. */
const offIn = (file: string, ...at: string[]): Switch => ({
  file,
  format: 'json',
  at,
  kind: 'rows',
  row: ({ name }, on) => (on ? null : name),
  says: (row, { name }) => (row === name ? false : null),
});

const hooksIn = (...files: string[]): HookPlace => ({
  files: files.map((file) => ({ file, format: 'json' })),
  events: [...commonEvents, { name: 'Notification', matches: true }],
  allOff: files.map((file) => ({ file, format: 'json', at: ['disableAllHooks'], value: true })),
  folderAs: 'CLAUDE_PROJECT_DIR',
});

const rulesIn = (...files: string[]): RulePlace[] => files.map((file) => ({ file, format: 'json', kind: 'lists', at: ['permissions'] }));

/** Of a project's settings: how Claude talks, what it leaves out, what it may not do. */
const harmless = [
  '$schema', 'model', 'effortLevel', 'language', 'outputStyle', 'alwaysThinkingEnabled', 'attribution', 'includeCoAuthoredBy', 'companyAnnouncements', 'plansDirectory',
  'respectGitignore', 'spinnerTipsEnabled', 'spinnerVerbs', 'skillOverrides', 'disabledMcpjsonServers', 'permissions.deny', 'permissions.ask', 'permissions.disableBypassPermissionsMode',
  // They only agree to servers of `.mcp.json`, and each of those counts by itself.
  'enableAllProjectMcpServers', 'enabledMcpjsonServers',
];

export const claudePlaces: Places = {
  id: 'claude',
  label: 'Claude Code',
  person(where) {
    const folder = own(where);
    const settings = path.join(folder, 'settings.json');
    // What the project says beats what the person says for all of them.
    const files = [...(where.project ? settingsOf(where.project) : []), settings];
    const servers: ServerPlace = { file: state(where), format: 'json', at: ['mcpServers'], form };
    const offList = where.project ? offIn(state(where), 'projects', where.project, 'disabledMcpServers') : undefined;
    return {
      instructions: [[path.join(folder, 'CLAUDE.md')]],
      newInstructions: path.join(folder, 'CLAUDE.md'),
      notes: [
        { folder: path.join(folder, 'rules'), ending: '.md' },
        // What Claude writes down for itself about this project.
        ...(where.project ? [{ folder: path.join(folder, 'projects', where.project.replace(/[^A-Za-z0-9]/g, '-'), 'memory'), ending: '.md' }] : []),
      ],
      skills: [path.join(folder, 'skills')],
      skillSwitches: { read: files.map(skillsIn), write: skillsIn(settings) },
      helpers: { folder: path.join(folder, 'agents'), format: 'md', switches: { read: files.map(helpersIn), write: helpersIn(settings) } },
      servers: [
        { ...servers, offList, onlyHere: true },
        // For this person and this project, not in the project's own files.
        ...(where.project ? [{ ...servers, at: ['projects', where.project, 'mcpServers'], offList, onlyHere: true }] : []),
      ],
      plugins: {
        kind: 'command',
        program: (environment) => programOf(environmentFor(environment)),
        list: ['plugin', 'list', '--json'],
        read: ({ id, version, scope, enabled, installPath }) =>
          typeof id !== 'string'
            ? null
            : {
                id,
                name: id.split('@')[0]!,
                version: typeof version === 'string' ? version : null,
                on: typeof enabled === 'boolean' ? enabled : null,
                folder: typeof installPath === 'string' ? installPath : null,
                scope: typeof scope === 'string' ? scope : null,
              },
        turn: ({ id, scope }, on) => ['plugin', on ? 'enable' : 'disable', ...(scope ? ['--scope', scope] : []), '--', id],
      },
      hooks: hooksIn(settings),
      habits: {
        file: { file: settings, format: 'json' },
        // Its library is loaded only when somebody asks.
        style: { at: ['outputStyle'], over: files.slice(0, -1).map((file) => ({ file, format: 'json' })), names: async (environment) => (await import('./models.ts')).styles(environment) },
        sandbox: { at: ['sandbox', 'enabled'] },
        foldAt: { at: ['autoCompactWindow'], least: 100_000 },
        reserve: { at: ['fallbackModel'] },
        sandboxMore: { auto: ['sandbox', 'autoAllowBashIfSandboxed'], excluded: ['sandbox', 'excludedCommands'] },
        codeMode: { at: ['env', 'CLAUDE_CODE_EXPERIMENTAL_CODE_MODE'], on: '1' },
      },
      rules: rulesIn(settings),
      checkup: { program: (environment) => programOf(environmentFor(environment)), words: ['doctor'] },
      pluginActs: {
        program: 'claude', example: 'commit-commands@claude-plugins-official',
        add: (name) => ['plugin', 'install', '--', name],
        update: ({ id, scope }) => ['plugin', 'update', ...(scope ? ['--scope', scope] : []), '--', id],
        remove: ({ id, scope }) => ['plugin', 'uninstall', ...(scope ? ['--scope', scope] : []), '--', id],
        source: { example: 'anthropics/claude-plugins-official', add: (address) => ['plugin', 'marketplace', 'add', '--', address] },
      },
    };
  },
  project(folder, where) {
    const [local, shared] = settingsOf(folder) as [string, string];
    const person = path.join(own(where), 'settings.json');
    const files = [local, shared, person];
    return {
      instructions: [[path.join(folder, 'CLAUDE.md'), path.join(folder, 'AGENTS.md')], [path.join(folder, '.claude/CLAUDE.md')], [path.join(folder, 'CLAUDE.local.md')]],
      newInstructions: path.join(folder, 'CLAUDE.md'),
      notes: [{ folder: path.join(folder, '.claude/rules'), ending: '.md' }],
      skills: [path.join(folder, '.claude/skills')],
      skillSwitches: { read: files.map(skillsIn), write: skillsIn(local) },
      helpers: { folder: path.join(folder, '.claude/agents'), format: 'md', switches: { read: files.map(helpersIn), write: helpersIn(local) } },
      servers: [{ file: path.join(folder, '.mcp.json'), format: 'json', at: ['mcpServers'], form, offList: offIn(local, 'disabledMcpjsonServers') }],
      hooks: hooksIn(shared, local),
      rules: rulesIn(shared, local),
      starts: {
        settings: [{ file: local, harmless }, { file: shared, harmless }],
        code: ['workflows', 'routines', 'plugins', 'scheduled_tasks.json'].map((name) => path.join(folder, '.claude', name)),
        texts: ['skills', 'commands', 'agents'].map((name) => path.join(folder, '.claude', name)),
      },
    };
  },
};
