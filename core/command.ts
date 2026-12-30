// The command `cindertrack` of a person. That of an agent in a chat is `cli.ts`.
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { renderUnicodeCompact } from 'uqr';
import { leaveLogin } from './at-login.ts';
import { askHere } from './command/knocks.ts';
import { reachCore, type Reached } from './command/reach.ts';
import type { GoalStanding, Standing } from './command/standing.ts';
import { holderOf, isHeld } from './hold.ts';
import { endAllIn, goesOn } from './living.ts';
import type { Reach } from './auth/reach.ts';
import type { Restart } from '../protocol/more-settings.ts';
import { ours, programAt } from './programs.ts';
import { readStartOptions } from './start-options.ts';
import { version } from './version.ts';

const help = `cindertrack <command>

  Where ct is installed (docs/terminal.md), it opens here in the terminal without a command. cindertrack "<words>"
  then begins a chat with them, -c goes on with the last one of this folder, -p "<words>" prints the answer

  start [--open]        Start it here, until Ctrl+C. --open: and sign a browser of this computer in
  stop [--all]          End it. Agents at work go on, and the next start takes them up. --all: end agents and terminals too
  status                Whether it runs, what is at work, and what waits for you
  pair                  A link and a QR code that sign in one more browser or phone
  goal "<wish>"         Let an agent work on it, in the project around this folder
       --project <folder>
       --level <saver|balanced|thorough>
       --wait           Until it is ready (ends with 0), asks you something (2) or failed (1)
  update [--back]       Bring the newest version, which takes the place of the one that runs. --back: the one before it again
  remove                End all of it, start it no more at login, and say what stays and how to delete that. It deletes nothing

  --json                One line for a program instead of words
  --version, --help

CINDERTRACK_HOME names the data folder (${path.join('~', '.cindertrack')}), CINDERTRACK_PORT the port (3010).`;

const { values, positionals: [name, ...words] } = read();
const { home } = readStartOptions(process.env);
const say = (text: string, facts: object) => console.log(values.json ? JSON.stringify(facts) : text);

function read() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        open: { type: 'boolean' }, all: { type: 'boolean' }, json: { type: 'boolean' }, wait: { type: 'boolean' }, back: { type: 'boolean' }, project: { type: 'string' }, level: { type: 'string' },
        help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (error) {
    console.error(`${(error as Error).message}\n\n${help}`);
    process.exit(1);
  }
}

async function start(): Promise<number> {
  const main = programAt('core/main');
  const flags = (['open', 'json'] as const).filter((flag) => values[flag]).map((flag) => `--${flag}`);
  // In place of this process, as `start.mjs` does and for its reasons.
  if (process.platform !== 'win32') process.execve!(process.execPath, [process.execPath, ...process.execArgv, '--optimize-for-size', main, ...flags], process.env);
  await import(pathToFileURL(main).href);
  return 0;
}

const nowhere = () => new Error(`No CinderTrack runs with its data in ${home}. To start it: ${ours} start`);
async function there(): Promise<Reached> {
  const core = await reachCore(home);
  if (!core) throw nowhere();
  return core;
}

/** Ends the core in good order and leaves the rest alone. `working`: how many agents were at it. Null: none ran. */
async function endCore(): Promise<{ working: number; asking: number } | null> {
  const core = await reachCore(home);
  if (!core) return null;
  const { working } = await core.call<{ working: number }>('POST', '/api/end');
  // Checks that run may take a moment to be ended.
  for (const giveUp = Date.now() + 60_000; isHeld(home); await pause(50)) {
    if (Date.now() > giveUp) throw new Error(`It was told to end and has not yet: ${holderOf(home)}.`);
  }
  return { working, asking: core.standing.waiting.filter(({ what, goalId }) => what === 'asks' && !goalId).length };
}

async function stop(): Promise<number> {
  const ended = await endCore();
  const { runners, terminals } = goesOn(home);
  const busy = runners.filter((one) => one.busy).length;
  const asking = Math.min(ended?.asking ?? 0, busy);
  // Beside no core nobody can tell who works from who waits.
  const working = ended?.working ?? busy;
  const head = ended ? 'CinderTrack has ended.' : `No CinderTrack runs with its data in ${home}.`;
  const facts = { running: false, stopped: ended !== null, home, ...(ended && { working }) };
  if (values.all) {
    await endAllIn(home);
    const gone = [busy > 0 && many(busy, 'agent'), terminals > 0 && many(terminals, 'terminal')].filter(Boolean).join(' and ');
    say(`${head} ${gone ? `Ended with it: ${gone}.` : 'Nothing else ran.'}`, { ...facts, ended: { agents: busy, terminals } });
    return 0;
  }
  const still = [
    working > 0 && `${working === 1 ? '1 agent still works and goes' : `${working} agents still work and go`} on; the next start takes up what they did.`,
    asking > 0 && `${asking === 1 ? '1 agent waits' : `${asking} agents wait`} for your answer, until the next start.`,
    terminals > 0 && `${terminals === 1 ? '1 terminal stays' : `${terminals} terminals stay`} open.`,
  ].filter(Boolean);
  const rest = still.length > 0 ? `${still.join(' ')}\nTo end that too: ${ours} stop --all` : ended ? 'No agent was at work.' : '';
  say(`${head} ${rest}`.trim(), { ...facts, ...((asking > 0 || terminals > 0) && { asking, terminals }) });
  return 0;
}
const many = (count: number, what: string) => `${count} ${what}${count === 1 ? '' : 's'}`;

/** Ends all of it and takes back what it set up outside its folder. What is the person's stays, with the words that delete it. */
async function remove(): Promise<number> {
  const core = await reachCore(home);
  // Only a core knows whether the address for the phone is ours.
  const reach = await core?.call<Reach>('POST', '/api/reach', { on: false }).catch(() => null);
  await endCore();
  const login = await leaveLogin({ system: process.platform, uid: process.getuid?.() ?? 0, home: homedir(), data: home, environment: process.env });
  await endAllIn(home);
  const quoted = `'${home.replaceAll("'", `'\\''`)}'`;
  const phone = reach && reach.state !== 'on' ? '' : '\n\nIf you opened an address for your phone and it is still there, this names its port: tailscale serve status\nAnd this ends it: tailscale serve --https=<port> off';
  say(`Nothing of CinderTrack runs any more${login === 'done' ? ', and it no longer starts when you sign in' : ''}.${login === 'other' ? ' What starts at your sign-in belongs to another CinderTrack and stays.' : ''}${phone}

Nothing was deleted. What stays, and what deletes it:

  Chats, settings, and work in folders of their own that was not committed
    rm -rf ${quoted}
  In each project, what Git remembers. Branches made for goals and helpers stay until you delete them
    git worktree prune
    git for-each-ref --format='delete %(refname)' refs/cindertrack | git update-ref --stdin
  The program, if you installed it with -g
    npm uninstall -g cindertrack

For the desktop app: https://github.com/emberlinelabs/cindertrack#remove`, { running: false, home, login });
  return 0;
}

async function status(): Promise<number> {
  const core = await reachCore(home);
  if (!core) {
    say(`Not running. Data in ${home}`, { running: false, home });
    return 1;
  }
  const { name: _, ...standing } = core.standing;
  say(inWords(core.standing), { running: true, ...standing });
  return 0;
}

function inWords({ version, address, home, pid, working, waiting, people = [] }: Standing): string {
  const part = (head: string, lines: string[]) => (lines.length > 0 ? `\n\n${head} (${lines.length})\n${lines.map((line) => `  ${line}`).join('\n')}` : '');
  return `CinderTrack ${version} on ${address}, data in ${home}, process ${pid}` +
    part('At work', working.map(({ title, project }) => `${title} · ${project}`)) +
    part('At work for others', people.map(({ name, working }) => `${name}: ${working}`)) +
    part('Waits for you', waiting.map(({ what, title, project, text }) => `${title} · ${project}: ${what === 'ready' ? 'ready to be looked at' : text}`)) +
    (working.length + waiting.length + people.length === 0 ? '\n\nNothing is at work, and nothing waits for you.' : '');
}

async function pair(): Promise<number> {
  const core = await there();
  const { code, link, until } = await core.call<{ code: string; link: string; until: number }>('POST', '/api/codes');
  const isForPhones = !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(link).hostname);
  // A picture is for a phone, and at an address of this computer alone a phone would only find itself.
  const picture = isForPhones ? `${renderUnicodeCompact(link, { border: 4 })}\n` : '';
  const reach = values.json ? null : await core.call<Reach>('GET', '/api/reach').catch(() => null);
  const missing = isForPhones || values.json ? '' : `\n\nThis link is for a browser on this computer. ${whatLacks(reach)}`;
  say(`${picture}${link}\n\nOr type ${code}. It lets one device in, until ${new Date(until).toLocaleTimeString()}.${missing}`, { code, link, until });
  if (reach?.way !== 'anywhere' || !process.stdin.isTTY) return 0;
  console.log('\nA device that comes from outside your Tailscale network is asked about here and in the app. Ctrl+C ends the waiting here.');
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  const left = new AbortController();
  // Ctrl+C closes them, and nothing else does before the end.
  lines.once('close', () => left.abort());
  await askHere({ core, code, until, left: left.signal, ask: (question, signal) => lines.question(question, { signal }), say: console.log, wait: () => pause(1000, undefined, { signal: left.signal }).catch(() => {}) }).finally(() => lines.close());
  return 0;
}

/** Why no phone can open this computer yet, and the way there. */
function whatLacks(reach: Reach | null): string {
  const then = `Then open Settings, Devices and people, press "Open it for the phone", and run ${ours} pair again.`;
  switch (reach?.state) {
    case 'not-installed': return `A phone cannot open it: Tailscale, which brings it here, is not installed. Install it on this computer and on the phone (https://tailscale.com). ${then}`;
    case 'not-connected': return `A phone cannot open it: Tailscale is installed but not connected. Open it and sign in. ${then}`;
    case 'not-allowed': return `A phone cannot open it: your Tailscale network does not allow HTTPS addresses yet. Allow them at ${reach.link}. ${then}`;
    case 'taken': return `A phone cannot open it: another program (${reach.by}) has the address on your Tailscale network. To end that: ${reach.toEnd}. ${then}`;
    default: return `A phone cannot open it until you open Settings, Devices and people, and press "Open it for the phone". Then run ${ours} pair again.`;
  }
}

async function goal(): Promise<number> {
  const wish = words.join(' ');
  if (!wish.trim()) throw new Error('What is it you wish for? ' + `${ours} goal "<wish>"`);
  const core = await there();
  const { goalId, title, project } = await core.call<{ goalId: string; title: string; project: string }>('POST', '/api/wishes', { wish, folder: path.resolve(values.project ?? '.'), level: values.level });
  const link = `${core.standing.address}/goal/${goalId}`;
  if (!values.json) console.log(`An agent works on "${title}" in ${project}: ${link}`);
  const { state, text, options } = values.wait ? await endOf(goalId) : { state: 'working', text: null, options: [] };
  if (values.json) console.log(JSON.stringify({ goalId, title, project, link, state, text, options }));
  else if (state === 'ready') console.log('It is ready to be looked at.');
  else if (state === 'asks') console.log(`It asks: ${text}${options.map((one) => `\n  ${one}`).join('')}`);
  else if (state === 'failed') console.error(`It did not get there: ${text}`);
  return { working: 0, ready: 0, asks: 2, failed: 1 }[state]!;
}

/** Until the goal needs somebody. A core that starts anew meanwhile is waited for, at whatever address it has then. */
async function endOf(goalId: string): Promise<GoalStanding> {
  let failed = 0;
  for (let away = 0; ; await pause(500)) {
    const now = await reachCore(home).then((core) => core?.call<GoalStanding>('GET', `/api/wishes/${goalId}`)).catch(() => undefined);
    away = now ? 0 : away + 1;
    if (away > 240) throw new Error(`CinderTrack has ended meanwhile. The agent goes on; after the next start: ${ours} status`);
    // Twice, because between two turns the core may just be sending the agent on.
    failed = now?.state === 'failed' ? failed + 1 : 0;
    if (now && now.state !== 'working' && (now.state !== 'failed' || failed > 1)) return now;
  }
}

/** As the button in the settings, and it waits until the other one runs. */
async function update(): Promise<number> {
  const core = await there();
  const { press, newer, before } = await core.call<Restart>('GET', '/api/restart');
  const to = values.back ? before : (newer?.version ?? null);
  if (!press || to === null) {
    const why = values.back ? 'There is no version to go back to.' : newer ? `This CinderTrack is brought up to date where it came from: ${newer.command ?? newer.page}` : `Nothing newer than ${core.standing.version} is known here. The list of versions is asked once an hour.`;
    say(why, { updated: false, version: core.standing.version });
    return values.back || newer ? 1 : 0;
  }
  const began = Date.now();
  await core.call('POST', '/api/update', { to: values.back ? 'before' : 'newer' });
  for (let told = ''; ; await pause(500)) {
    const now = await reachCore(home).catch(() => null);
    const its = await now?.call<Restart>('GET', '/api/restart').catch(() => null);
    if (its?.failed && its.failed.at >= began) throw new Error(`${to} did not take over${its.failed.why ? `, and nothing was changed: ${its.failed.why}` : '. The version before it runs again.'}`);
    const step = its?.under?.step;
    if (step && step !== told && !values.json) console.log({ fetching: `npm fetches ${to}.`, trying: `${to} is tried with a copy of your data.`, going: `Going over to ${to}.` }[step]);
    told = step ?? told;
    if (now && now.standing.version === to && !step) break;
    if (Date.now() - began > 30 * 60_000) throw new Error(`${to} is not there yet. To see how it stands: ${ours} status`);
  }
  say(`CinderTrack ${to} runs.${values.back ? '' : ' If it does not hold in its first minute, the one before comes back by itself.'}`, { updated: true, version: to });
  return 0;
}

/** Asked of a new version by the one that runs. It is in no help, for a person has nothing from it. */
async function tryOutHere(): Promise<number> {
  console.log(JSON.stringify(await (await import('./update/try-out.ts')).tryOut(home)));
  return 0;
}

const commands: Record<string, () => Promise<number>> = { start, stop, status, pair, goal, update, remove, 'try-out': tryOutHere };
if (values.version) console.log(version);
else if (values.help || name === undefined || !Object.hasOwn(commands, name)) {
  if (name !== undefined && !values.help) console.error(`There is no command "${name}".\n`);
  console.log(help);
  process.exitCode = values.help || name === undefined ? 0 : 1;
} else {
  process.exitCode = await commands[name]!().catch((error: Error) => {
    console.error(error.message);
    return 1;
  });
}
