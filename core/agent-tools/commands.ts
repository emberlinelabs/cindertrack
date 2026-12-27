import { chmodSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { root } from '../programs.ts';

const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/**
 * A folder with nothing but the command `cindertrack`, for the PATH of agents that have our tools in their shell: nothing has to be installed.
 * It leads to `cindertrack.mjs`, which stays where it is over all builds. shortcut: no `.cmd`, until Pi is found on Windows.
 */
export function commandsIn(home: string): string {
  const folder = path.join(home, 'commands');
  const file = path.join(folder, 'cindertrack');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  // The Node that runs us, for there may be none in the PATH of the agent; an update of Node may take ours away.
  writeFileSync(`${file}.new`, `#!/bin/sh\nnode=${quoted(process.execPath)}\n[ -x "$node" ] || node=node\nexec "$node" ${quoted(path.join(root, 'cindertrack.mjs'))} "$@"\n`);
  chmodSync(`${file}.new`, 0o700);
  // Whole at every moment: an agent may be calling it.
  renameSync(`${file}.new`, file);
  return folder;
}
