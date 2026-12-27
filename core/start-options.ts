import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export type StartOptions = {
  port: number;
  home: string;
  /** Besides those of this computer: where a proxy of the owner's own lets the app be opened. */
  addresses: string[];
  /** Read in place of `~/.ssh/config`, by us and by ssh (`-F`). */
  sshConfig: string | null;
  /** The packed app that is sent to other machines, in place of the one in `dist/`. */
  pack: string | null;
};

// Both belong to the owner's older app, which may be running beside this one.
const refusedPort = 3002;
const refusedFolder = '.emberline';

export function readStartOptions(env: NodeJS.ProcessEnv): StartOptions {
  const wantedPort = env.CINDERTRACK_PORT || '3010';
  const port = Number(wantedPort);
  if (!/^\d+$/.test(wantedPort) || port > 65535) throw new Error(`CINDERTRACK_PORT is not a port: ${wantedPort}`);
  if (port === refusedPort) throw new Error(`CINDERTRACK_PORT may not be ${refusedPort}: another app lives there.`);

  const home = path.resolve(env.CINDERTRACK_HOME || path.join(homedir(), '.cindertrack'));
  for (const place of [home, realPlace(home)]) {
    // In lower case, because macOS and Windows take both spellings for one folder.
    if (place.toLowerCase().split(path.sep).includes(refusedFolder))
      throw new Error(`CINDERTRACK_HOME may not be in a folder named ${refusedFolder}: ${place}`);
  }
  const addresses = (env.CINDERTRACK_ADDRESSES ?? '').split(',').map((address) => address.trim()).filter(Boolean);
  for (const address of addresses)
    if (!/^https?:$/.test(URL.parse(address)?.protocol ?? '') || new URL(address).origin !== address)
      throw new Error(`CINDERTRACK_ADDRESSES takes addresses such as https://name.example, with commas between them, not: ${address}`);
  return { port, home, addresses, sshConfig: env.CINDERTRACK_SSH_CONFIG ? path.resolve(env.CINDERTRACK_SSH_CONFIG) : null, pack: env.CINDERTRACK_PACK ? path.resolve(env.CINDERTRACK_PACK) : null };
}

/** Where a folder really is, links followed, also when its last parts are not there yet. */
function realPlace(folder: string): string {
  if (existsSync(folder)) return realpathSync(folder);
  const parent = path.dirname(folder);
  return parent === folder ? folder : path.join(realPlace(parent), path.basename(folder));
}
