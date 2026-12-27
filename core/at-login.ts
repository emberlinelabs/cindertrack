import { execFile } from 'node:child_process';
import { closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { AtLoginWishSchema, type AtLogin } from '../protocol/more-settings.ts';
import { check, type Route } from './http.ts';
import { Refusal } from './refusal.ts';
import type { Store } from './store/open.ts';

/** Has the system start the core when the person signs in: a launch agent on a Mac, a user unit of systemd on Linux. */

const label = 'app.cindertrack';
const unit = 'cindertrack.service';
const mostLog = 1024 * 1024;

/** Runs a program of the system; tests give their own, so that none of them ever changes a real computer. */
export type RunSystem = (program: string, args: string[]) => Promise<{ code: number; said: string }>;

export interface AtLoginPorts {
  system: NodeJS.Platform;
  uid: number;
  /** The person's home folder, and our data. */
  home: string;
  data: string;
  environment: NodeJS.ProcessEnv;
  /** What starts the core. */
  command: string[];
  store: Pick<Store, 'settings' | 'devices'>;
  stop(): void;
  run?: RunSystem;
}

type Place = Pick<AtLoginPorts, 'system' | 'uid' | 'home' | 'environment'>;
const fileOf = ({ system, home, environment }: Place) => (system === 'darwin'
  ? path.join(home, 'Library/LaunchAgents', `${label}.plist`)
  : path.join(environment.XDG_CONFIG_HOME || path.join(home, '.config'), 'systemd/user', unit));
const isOf = (data: string, text: string, isMac: boolean) => text.includes(isMac ? `<string>${xml(data)}</string>` : quoted(`CINDERTRACK_HOME=${data}`));

/** Nothing starts it at login any more. `not`: nothing did. `other`: what does is another one's, and stays. */
export async function leaveLogin(place: Place & { data: string; run?: RunSystem }): Promise<'not' | 'other' | 'done'> {
  const { system, uid, data, run = runSystem } = place;
  const file = fileOf(place);
  const isMac = system === 'darwin';
  if (!existsSync(file)) return 'not';
  if (!isOf(data, readFileSync(file, 'utf8'), isMac)) return 'other';
  if (isMac) {
    rmSync(file, { force: true });
    const { code, said } = await run('launchctl', ['print', `gui/${uid}/${label}`]);
    const pid = Number(/^\s*pid = (\d+)/m.exec(said)?.[1]);
    // It would end the core that is asked. What the system still knows of it goes when the person signs out.
    if (code === 0 && pid !== process.pid) await run('launchctl', ['bootout', `gui/${uid}/${label}`]);
    return 'done';
  }
  await run('systemctl', ['--user', 'disable', unit]);
  rmSync(file, { force: true });
  await run('systemctl', ['--user', 'daemon-reload']);
  return 'done';
}

export function atLoginOn({ system, uid, home, data, environment, command, store, stop, run = runSystem }: AtLoginPorts) {
  const isMac = system === 'darwin';
  // An AppImage lies in a folder that is there while it runs, under another name each time.
  const isMounted = Boolean(environment.APPDIR) && command.some((word) => word.startsWith(`${environment.APPDIR}/`));
  const can = (isMac || system === 'linux') && !isMounted;
  const file = fileOf({ system, uid, home, environment });
  const logFile = path.join(data, 'at-login.log');
  const service = `gui/${uid}/${label}`;
  /** Only what the core needs to start as it does now: no key of the person's shell is written down. */
  const handedOn = Object.entries({ ...environment, CINDERTRACK_HOME: data }).filter((entry): entry is [string, string] => /^(PATH|LANG|CINDERTRACK_(HOME|PORT|ADDRESSES))$/.test(entry[0]) && Boolean(entry[1]));

  const program = isMac ? inPlist(command) : inUnit(command);
  const written = () => (existsSync(file) ? readFileSync(file, 'utf8') : null);
  const isOurs = (text: string) => isOf(data, text, isMac);

  async function stateNow(): Promise<AtLogin['state']> {
    const text = can ? written() : null;
    if (text === null) return 'off';
    if (!isOurs(text)) return 'other';
    if (!text.includes(program) || command.some((word) => path.isAbsolute(word) && !existsSync(word))) return 'blocked';
    if (isMac) return new RegExp(`"${label}" => (disabled|true)`).test((await run('launchctl', ['print-disabled', `gui/${uid}`])).said) ? 'blocked' : 'on';
    return (await run('systemctl', ['--user', 'is-enabled', unit])).said.trim() === 'enabled' ? 'on' : 'blocked';
  }

  const write = () => writeFileSync(file, isMac ? plist(program, handedOn, logFile) : unitFile(program, handedOn, logFile), { mode: 0o644 });

  async function switchOn(): Promise<void> {
    if ((await stateNow()) === 'other') throw new Refusal(409, 'other', `Another CinderTrack is started at login already: ${file}`);
    mkdirSync(path.dirname(file), { recursive: true });
    write();
    // Neither starts it now: one runs already, and the next sign-in finds the file.
    if (isMac) {
      if ((await stateNow()) === 'blocked') await run('launchctl', ['enable', service]);
      return;
    }
    for (const words of [['daemon-reload'], ['enable', unit]]) {
      const { code, said } = await run('systemctl', ['--user', ...words]);
      if (code === 0) continue;
      rmSync(file, { force: true });
      throw new Refusal(409, 'cannot', `This computer did not take it: ${said.trim().slice(-300) || 'systemd does not answer'}`);
    }
  }

  async function switchOff(): Promise<void> {
    if (can && (await leaveLogin({ system, uid, home, data, environment, run })) === 'other') throw new Refusal(409, 'other', `That belongs to another CinderTrack: ${file}`);
  }

  function logEnd(): string | null {
    if (!existsSync(logFile)) return null;
    const handle = openSync(logFile, 'r');
    try {
      const { size } = fstatSync(handle);
      const bytes = Buffer.alloc(Math.min(size, 4096));
      readSync(handle, bytes, 0, bytes.length, size - bytes.length);
      const text = bytes.toString('utf8');
      // The first line is cut.
      return (size > bytes.length ? text.slice(text.indexOf('\n') + 1) : text).trim() || null;
    } finally {
      closeSync(handle);
    }
  }

  async function answer(): Promise<AtLogin> {
    const state = await stateNow();
    const hasPhone = store.devices.list().some(({ name }) => /iphone|ipad|android/i.test(name));
    return {
      can, state,
      isSo: environment.CINDERTRACK_AT_LOGIN === '1',
      offer: can && state === 'off' && hasPhone && store.settings.get('all', 'at-login-answered') !== true,
      log: logEnd(), logFile,
    };
  }

  const routes: Route[] = [
    { method: 'GET', path: '/api/at-login', for: 'device', run: async () => ({ body: await answer() }) },
    {
      method: 'POST',
      path: '/api/at-login',
      for: 'device',
      async run({ body }) {
        const { on } = check(AtLoginWishSchema, body);
        if (on !== undefined && !can) throw new Refusal(409, 'cannot', 'Here CinderTrack cannot be started at login yet.');
        if (on !== undefined) await (on ? switchOn() : switchOff());
        store.settings.set('all', 'at-login-answered', true);
        return { body: await answer() };
      },
    },
    {
      method: 'POST',
      path: '/api/stop',
      for: 'device',
      run() {
        // The answer goes first.
        setTimeout(stop, 200);
        return {};
      },
    },
  ];

  // Nobody else keeps it short.
  if (existsSync(logFile) && statSync(logFile).size > mostLog) truncateSync(logFile);
  // After an update the Node or the folder it names may be gone, or an older version has written it.
  const before = can ? written() : null;
  if (before !== null && isOurs(before) && !(before.includes(program) && before.includes(isMac ? again.darwin : again.linux))) {
    try {
      write();
      if (!isMac) void run('systemctl', ['--user', 'daemon-reload']);
    } catch (error) {
      console.error('What starts CinderTrack at login could not be written anew:', error);
    }
  }
  /** `logOfThis`: null where this server was started another way, and the file is an old one. */
  return { routes, logOfThis: () => (environment.CINDERTRACK_AT_LOGIN === '1' ? logEnd() : null) };
}

/**
 * The Node of the search path when that is a link to this very one: a package manager keeps its name over all versions. Only the file itself may be
 * the link, for some tools link a whole folder for one terminal.
 */
export function lastingNode(environment: NodeJS.ProcessEnv, node: string): string {
  const files = (environment.PATH ?? '').split(path.delimiter).filter((folder) => path.isAbsolute(folder)).map((folder) => path.join(folder, 'node'));
  return files.find((file) => {
    try {
      return lstatSync(file).isSymbolicLink() && realpathSync(file) === realpathSync(node);
    } catch {
      return false;
    }
  }) ?? node;
}

const runSystem: RunSystem = (program, args) =>
  new Promise((resolve) => {
    execFile(program, args, { timeout: 10_000 }, (error, stdout, stderr) => resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, said: `${stdout}${stderr}` }));
  });

/** After a failure it is begun again, and after nothing else: whoever ended it meant that. Where it fails at once, only every minute or half. */
const again = {
  darwin: `  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>60</integer>`,
  linux: 'Restart=on-failure\nRestartSec=30',
};

const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inPlist = (command: string[]) => command.map((word) => `    <string>${xml(word)}</string>`).join('\n');
const plist = (program: string, environment: [string, string][], logFile: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
${program}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
${[...environment, ['CINDERTRACK_AT_LOGIN', '1']].map(([name, value]) => `    <key>${name}</key><string>${xml(value!)}</string>`).join('\n')}
  </dict>
  <key>RunAtLoad</key><true/>
${again.darwin}
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>${xml(logFile)}</string>
  <key>StandardErrorPath</key><string>${xml(logFile)}</string>
</dict>
</plist>
`;

/** As systemd reads it: "%" stands for something of its own there, and "$" in a command. */
const quoted = (text: string) => `"${text.replace(/[\\"]/g, '\\$&').replaceAll('%', '%%')}"`;
const inUnit = (command: string[]) => `ExecStart=${command.map((word) => quoted(word).replaceAll('$', '$$$$')).join(' ')}\n`;
const unitFile = (program: string, environment: [string, string][], logFile: string) => `[Unit]
Description=CinderTrack
# It never gives up: what stands in the way may be gone in an hour.
StartLimitIntervalSec=0

[Service]
${program}${[...environment, ['CINDERTRACK_AT_LOGIN', '1']].map(([name, value]) => `Environment=${quoted(`${name}=${value}`)}`).join('\n')}
StandardOutput=append:${logFile.replaceAll('%', '%%')}
StandardError=append:${logFile.replaceAll('%', '%%')}
# The agents' runners are to live on when the core stops.
KillMode=process
${again.linux}

[Install]
WantedBy=default.target
`;
