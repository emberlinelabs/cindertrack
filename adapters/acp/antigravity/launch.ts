import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { AgentOptions, Permission, StartInput } from '../../../protocol/commands.ts';
import type { Beside } from '../../contract.ts';

/** `agentMode`. Left to itself the program begins in its `auto`; an empty word is the mode that asks. For `free` we say yes ourselves. */
export const agentModes: Partial<Record<Permission, string>> = { ask: '', free: '', edits: 'accept-edits', auto: 'auto', plan: 'plan' };

/**
 * What the program loads for this chat alone lies in a folder of ours, which it is given as one it works in: https://antigravity.google/docs/customization-discovery.
 * Nothing of the person's own is written. Of our tools it is told all at once, not each when it is needed: https://antigravity.google/docs/mcp.
 */
export function furnish(folder: string, hooks: object, tools: StartInput['tools']): void {
  mkdirSync(path.join(folder, '.agents'), { recursive: true, mode: 0o700 });
  writeFileSync(path.join(folder, '.agents/hooks.json'), JSON.stringify(hooks), { mode: 0o600 });
  if (!tools) return;
  const plugin = path.join(folder, '.agents/plugins/cindertrack');
  mkdirSync(plugin, { recursive: true });
  const eager = Object.fromEntries((tools.names ?? []).map((name) => [name, { eager: true }]));
  writeFileSync(path.join(plugin, 'plugin.json'), JSON.stringify({ name: 'cindertrack', version: '1.0.0', description: 'CinderTrack' }));
  writeFileSync(path.join(plugin, 'mcp_config.json'), JSON.stringify({ mcpServers: { cindertrack: { url: tools.address, headers: { Authorization: `Bearer ${tools.token}` }, tools: eager } } }), { mode: 0o600 });
}

/** The words are those of https://antigravity.google/docs/cli/reference. `store`: those that open the store the chat lies in. */
export function launchOf(start: StartInput, { program, store, session, options, folder, title, editor, environment }: {
  program: string; store: readonly string[]; session: string; options: AgentOptions; folder: string; title: object; editor: string; environment: NodeJS.ProcessEnv;
}): Parameters<Beside['show']>[0] {
  const more = [...start.moreFolders, folder].map((one) => realpathSync(one));
  // For this run only: nothing of it is written into the person's settings. It asks about a folder under the name it was begun in, links and all.
  const settings = { agentMode: agentModes[options.permission], trustedWorkspaces: [...new Set([start.folder, realpathSync(start.folder), ...more])], title, editor };
  return {
    program,
    words: [
      ...store, '--no-server', '--conversation', session, ...more.flatMap((one) => ['--add-dir', one]),
      ...(options.model ? ['--model', options.model] : []), ...(options.effort ? ['--effort', options.effort] : []), '--settings', JSON.stringify(settings),
      ...(start.moreArgs ?? []),
    ],
    environment: environment as Record<string, string>,
  };
}
