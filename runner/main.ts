// One process per living chat. It is started with the path of its folder, stands in it, and is the leader of its own process group.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { adapterOf } from '../adapters/index.ts';
import { keepLibrariesIn } from '../adapters/library.ts';
import { keepWholeIn } from '../adapters/whole.ts';
import { withoutTokens } from '../protocol/identity.ts';
import { processesBelow, signal } from '../adapters/processes.ts';
import { commandFor, createHold } from './awake.ts';
import { besideOver } from './beside.ts';
import { inTime } from './calls.ts';
import { live, troubleOf, type Ended, type Life, type StateFile } from './life.ts';
import { openLog } from './log.ts';
import { inShell, openDoor } from './mcp.ts';
import { claim, serve, type StartFile } from './socket.ts';
import { unsaid } from './unsaid.ts';

const MINUTE = 60_000;
const LONGEST_OUTPUT = 1024 * 1024;

const folder = process.argv[2];
if (!folder) throw new Error('runner/main.ts needs its folder');
const at = (name: string) => path.join(folder, name);
process.chdir(folder);
// `<data>/run/<this folder>`.
keepLibrariesIn(path.join(folder, '../../libraries'));

const start: StartFile = JSON.parse(fs.readFileSync(at('start.json'), 'utf8'));
const server = await claim(start);
// Another lives here, or the core waited in vain and has given this folder up.
if (!server || fs.existsSync(at('given-up'))) process.exit(3);

const log = openLog(folder);
const began = Date.now();
const writeState = (busy: boolean, ended?: Ended) => {
  const state: StateFile = { pid: process.pid, began, last: log.last, busy, ...(ended && { ended }) };
  try {
    fs.writeFileSync(at('state.json.new'), JSON.stringify(state), { mode: 0o600 });
    fs.renameSync(at('state.json.new'), at('state.json'));
  } catch (error) {
    // The disk is full or the folder gone. The core reads the rest from the log, or calls the runner lost.
    console.error(error);
  }
};
writeState(false);

// The core keeps the computer awake for all turns. When it is gone, or being started anew, each runner does it for its own.
const hold = createHold({ command: start.awake ? commandFor(process.platform, process.pid, process.env) : null });
let hasCore = false;
const line = serve(server, start, log, () => life, (isThere) => {
  hasCore = isThere;
  hold.need(!hasCore && life.busy);
});
const life: Life = live({
  log,
  openMs: 10 * MINUTE,
  // Whoever looks at the terminal may go on in it at any time.
  restMs: start.input.inTerminal ? null : start.restMs ?? 10 * MINUTE,
  graceMs: start.graceMs ?? 5_000,
  async open(tell) {
    fs.mkdirSync(at('agent'), { recursive: true, mode: 0o700 });
    const { offers, ...input } = start.input;
    keepWholeIn(input.outputs ?? null, (text) => withoutTokens(text, input.environment));
    const { ownAgent, ownCard } = input;
    const adapter = await adapterOf(input.adapter, ownAgent && [ownAgent], ownCard && [ownCard]);
    const tools = offers ? { ...(await openDoor({ offers, call: inTime(line.call, adapter.longestCall) })), names: offers.map(({ name }) => name) } : input.tools;
    const environment = { ...input.environment, ...(tools && adapter.abilities.tools === 'command' && inShell(tools)) };
    return adapter.open({ ...input, tools, environment, scratch: at('agent') }, unsaid(input.environment, tell), input.inTerminal && besideOver(line.call));
  },
  say: (id, error) => line.say({ type: 'done', id, ...(error && { error }) }),
  grown: line.pump,
  changed(busy) {
    writeState(busy);
    hold.need(!hasCore && busy);
  },
  over(ended) {
    try {
      writeState(false, ended);
      if (!start.pipe) fs.rmSync(at('sock'), { force: true });
    } finally {
      endEverything();
    }
  },
});

for (const name of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(name, () => void life.leave('terminated'));
process.on('uncaughtException', (error) => {
  console.error(error);
  void life.leave('crashed', troubleOf(error));
});
setInterval(() => {
  // Without its folder nobody can ever reach it again.
  if (!fs.existsSync(at('start.json'))) void life.leave('unreachable');
  else cutOutput();
}, start.lookMs ?? MINUTE);

/** Keeps the second half of `runner.txt` once it is longer than 1 MB. Whoever writes to it does so at its end, wherever that is. */
function cutOutput(): void {
  try {
    if (fs.statSync(at('runner.txt')).size <= LONGEST_OUTPUT) return;
    fs.writeFileSync(at('runner.txt'), fs.readFileSync(at('runner.txt')).subarray(-LONGEST_OUTPUT / 2));
  } catch (error) {
    console.error(error);
  }
}

/** Ends whatever the agent has left running, and this process with it. The line to the core breaks only when this process is really gone. */
function endEverything(): void {
  hold.end();
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(process.pid), '/T', '/F']);
  for (const pid of processesBelow(process.pid)) signal(pid, 'SIGKILL');
  signal(-process.pid, 'SIGKILL');
  process.exit();
}
