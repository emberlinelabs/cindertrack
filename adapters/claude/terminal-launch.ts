import fs from 'node:fs';
import path from 'node:path';

import type { AgentOptions, StartInput } from '../../protocol/commands.ts';
import type { Screen } from '../contract.ts';
import { trouble } from './asks.ts';
import { programOf } from './find.ts';
import { bringsCommand, house, pluginOf } from './folder.ts';
import { homeOf } from './outside.ts';
import { settingsOf } from './places.ts';
import { helperTools } from './reading.ts';
import { effortOf, modes, settingsFor } from './settings.ts';

/** Of a file of settings: what would keep our hooks from being heard. */
function aboutHooks(file: string): { disableAllHooks?: unknown; allowedHttpHookUrls?: unknown } {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) ?? {};
  } catch {
    // None, or not for Claude to read either.
    return {};
  }
}

/** How Claude's own program is begun on this session, as the SDK begins it for a chat without a terminal: the same settings, tools, skills and limits. */
export function launchOf(start: StartInput, parts: {
  options: AgentOptions;
  session: string;
  /** That of this chat: what its program has to read lies there. */
  folder: string;
  environment: Record<string, string>;
  /** It runs without what the project's folder brings. */
  isBare: boolean;
  isClosedTo: StartInput['closed'];
  hooks: { url: string; settings: object };
  /** Over the person's own environment. */
  more: Record<string, string>;
}): Pick<Screen, 'program' | 'words' | 'environment'> {
  const { options, session, folder, environment, isBare, isClosedTo, hooks, more } = parts;
  const known = [path.join(homeOf(environment), 'settings.json'), ...(isBare ? [] : settingsOf(start.folder))].map(aboutHooks);
  const allowedUrls = known.flatMap(({ allowedHttpHookUrls: urls }) => (Array.isArray(urls) ? [urls] : []));
  if (known.some(({ disableAllHooks }) => disableAllHooks === true)) throw trouble('no-hooks', 'Your settings of Claude switch all hooks off ("disableAllHooks"). Without them the chat cannot hear what happens in its terminal.');
  const same = settingsFor(start, { options, isBare, isClosedTo, folder, given: start.environment, more });
  const settings = {
    ...same,
    // Named by a flag, its program would ask about each of them whether it is to be trusted.
    permissions: { ...same.permissions, additionalDirectories: start.moreFolders },
    // From there the next message would begin another agent.
    disableAgentView: true,
    hooks: hooks.settings,
    ...(allowedUrls.length > 0 && { allowedHttpHookUrls: [...allowedUrls.flat(), hooks.url] }),
    // The person has chosen it here already.
    ...(options.permission === 'free' && { skipDangerousModePermissionPrompt: true }),
  };
  /** Both files hold a key to something of this chat. By its name the first is known in the list of processes, see `endLeftovers`. */
  const write = (name: string, value: object) => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
    return file;
  };
  const nothing = path.join(folder, 'nothing');
  if (isBare) fs.mkdirSync(nothing, { recursive: true });
  const { tools } = start;
  const allowed = tools?.names.map((name) => `mcp__${house}__${name}`).filter((name) => !bringsCommand(name)) ?? [];
  return {
    program: programOf(environment) ?? 'claude', environment,
    words: [
      '--resume', session, '--permission-mode', modes[options.permission], '--settings', write('claude-settings.json', settings),
      ...(options.model ? ['--model', options.model] : []), ...(options.effort ? ['--effort', effortOf(options.effort)] : []), ...(start.as ? ['--agent', start.as.name] : []),
      ...(isBare ? ['--project-config-root', nothing] : []), ...pluginOf(folder, start.skills).flatMap(({ path }) => ['--plugin-dir', path]),
      ...(allowed.length > 0 ? ['--allowedTools', allowed.join(',')] : []), ...(start.helpers ? [] : ['--disallowedTools', helperTools.join(',')]),
      ...(tools ? ['--mcp-config', write('claude-tools.json', { mcpServers: { [house]: { type: 'http', url: tools.address, headers: { Authorization: `Bearer ${tools.token}` }, alwaysLoad: true } } })] : []),
      ...(start.moreArgs ?? []),
    ],
  };
}
