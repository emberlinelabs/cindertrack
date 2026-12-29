import { app, autoUpdater } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, copyFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import type { Way } from './update.ts';

interface Ports {
  /** Asks where agents would end, and ends the core. False: the person would rather not. */
  leave(endsWork: boolean): Promise<boolean>;
  /** It did not work: the core of this version comes back. */
  stay(): void;
}

/** Null: this one was not installed, so nothing can be put in its place. */
export function wayHere(ports: Ports): Way | null {
  if (!app.isPackaged) return null;
  if (process.platform === 'darwin') return mac(ports);
  if (process.platform === 'win32') return windows(ports);
  const { APPIMAGE, APPDIR } = process.env;
  // Started out of the terminal of another AppImage we have its words, and would write over that one.
  if (APPIMAGE && APPDIR && process.execPath.startsWith(`${APPDIR}/`)) return appImage(APPIMAGE, ports);
  return process.execPath.startsWith('/opt/') ? deb(ports) : null;
}

/** Once the core has ended. What fails now would leave a window without one. */
async function change({ leave, stay }: Ports, endsWork: boolean, act: () => Promise<unknown>): Promise<void> {
  if (!(await leave(endsWork))) return;
  try {
    await act();
  } catch (error) {
    stay();
    throw error;
  }
}

/** Electron's own updater unpacks it and compares who signed it, and puts it in place when this app has gone, however it goes. */
function mac(ports: Ports): Way {
  // One that nobody waits for any more would end the app.
  autoUpdater.on('error', (error) => console.error('The updater says:', error));
  return {
    endsWork: false,
    file: (version) => `CinderTrack-${version}-mac-${process.arch}.zip`,
    async ready(file, version) {
      const feed = path.join(path.dirname(file), 'feed.json');
      writeFileSync(feed, JSON.stringify({ url: pathToFileURL(file).href, name: version }));
      autoUpdater.setFeedURL({ url: pathToFileURL(feed).href });
      const isHere = once(autoUpdater, 'update-downloaded');
      autoUpdater.checkForUpdates();
      await isHere;
    },
    take: () => change(ports, false, async () => {
      const failed = once(autoUpdater, 'error');
      autoUpdater.quitAndInstall();
      throw (await failed)[0];
    }),
  };
}

/** The installer, without a window. It ends what still runs out of the folder of the app, and that is agents and terminals too. */
function windows(ports: Ports): Way {
  return {
    endsWork: true,
    file: (version) => `CinderTrack-${version}-win-${process.arch}.exe`,
    take: (file) => change(ports, true, async () => {
      const installer = spawn(file, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' });
      await once(installer, 'spawn');
      installer.unref();
      app.quit();
    }),
  };
}

/** A shell waits until this one has gone. What Electron has for it would start out of the files that were just replaced. */
function startAgain(program: string): void {
  spawn('/bin/sh', ['-c', 'while kill -0 "$0" 2>/dev/null; do sleep 0.2; done; exec "$@"', String(process.pid), program, ...process.argv.slice(1)], { detached: true, stdio: 'ignore', cwd: homedir() }).unref();
  app.quit();
}

/** The one file it is, in the same place: what a person has put on the desktop goes on leading there. The old one stays mounted as long as the new one runs, for
 * it is handed what the mount hangs on; so the programs of agents and terminals stay readable. */
function appImage(place: string, ports: Ports): Way {
  return {
    endsWork: false,
    file: (version) => `CinderTrack-${version}-linux-x86_64.AppImage`,
    async take(file) {
      const next = `${place}.new`;
      try {
        copyFileSync(file, next);
        chmodSync(next, 0o755);
        await change(ports, false, async () => {
          renameSync(next, place);
          startAgain(place);
        });
      } finally {
        rmSync(next, { force: true });
      }
    },
  };
}

/** With all rights only a file is taken that nobody else can change any more: a copy, compared once it is one. */
const install = 'd=$(mktemp -d) && trap \'rm -rf "$d"\' EXIT && cp "$1" "$d/app.deb" && echo "$2  $d/app.deb" | sha256sum --check --quiet && apt-get install -y "$d/app.deb"';

/** The system asks for the password, and brings what the package needs besides. Only once the package is in does the core end. */
function deb(ports: Ports): Way {
  return {
    endsWork: false,
    file: (version) => `CinderTrack-${version}-linux-amd64.deb`,
    async take(file, sum) {
      await promisify(execFile)('pkexec', ['/bin/sh', '-c', install, 'sh', file, sum]).catch((error) => { throw new Error(error.stderr?.trim() || error.message); });
      await change(ports, false, async () => startAgain(process.execPath));
    },
  };
}
