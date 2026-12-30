import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { faultsIn } from '../../protocol/fault.ts';
import type { Far } from '../hands/far.ts';
import { handsDoor } from '../hands/door.ts';
import { newId } from '../../protocol/ids.ts';
import { MachineAddWishSchema, MachineWishSchema, type Machine } from '../../protocol/machines.ts';
import type { ChatLine, Topic } from '../../protocol/wire.ts';
import { check, type Route } from '../http.ts';
import type { Change, Lists, Ports, Which } from '../live/ports.ts';
import { bothOf, joined, partsOf } from './far-parts.ts';
import { writePrivate } from '../private-file.ts';
import { Refusal } from '../refusal.ts';
import type { Elsewhere } from '../ws.ts';
import { hostsIn, targetOf } from './hosts.ts';
import { createMachine, KeptSchema, type FarMachine, type Kept, type Self } from './machine.ts';
import { bringNode, nodes as pinned, type Nodes } from './node.ts';
import { passOn } from './pass.ts';
import { farShells } from './shells.ts';
import { createSsh, Trouble } from './ssh.ts';
import type { Pack } from './there.ts';
import { createThrough } from './through.ts';

const tickEvery = 5_000;
const most = 50;

export interface MachinesPorts {
  /** The folder with our own data. */
  home: string;
  /** In place of `~/.ssh/config`. */
  sshConfig: string | null;
  self: Self;
  /** How this computer is called on the others. */
  name: string;
  pack(): Pack | null;
  /** In place of the Node that goes to computers without one. */
  nodes?: Nodes;
  /** The projects on those that are reached over ssh alone: they are kept here. */
  far: Far;
}
export type Machines = ReturnType<typeof createMachines>;

/** The other computers of the person, each with a whole CinderTrack of its own. */
export function createMachines({ home, sshConfig, self, name, pack, nodes = pinned, far }: MachinesPorts) {
  const folder = path.join(home, 'machines');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  // Tokens stand in it, as in no other place of ours: whoever reads this file gets in over there.
  const file = path.join(folder, 'list.json');
  // A name of one letter: the path of a socket may have 103 bytes.
  const ssh = createSsh({ config: sshConfig, folder: path.join(home, 'm') });
  const all = new Map<string, FarMachine>();
  const changes = new Set<(change: Change) => void>();
  const news = new Set<(topics: Topic[]) => void>();

  const keep = () => writePrivate(file, [...all.values()].map((one) => one.kept));
  const tell = (...topics: Topic[]) => {
    for (const listener of news) listener(topics);
  };
  const changed = (which: Which) => {
    for (const listener of changes) listener({ ...which, rows: [] });
  };
  const find = (id: string) => all.get(id) ?? null;
  far.use((id) => { const machine = find(id); return machine?.kept.way === 'ssh' ? { name: machine.kept.name, hands: machine.hands } : null; });
  const through = createThrough(find);

  function make(kept: Kept): FarMachine {
    const machine: FarMachine = createMachine(kept, {
      ssh, folder, name, pack, nodes, keep, changed,
      bringNode: (build, its, told) => bringNode(build, its, process.env, told),
      self: () => self,
      told: () => tell('machines'),
      turned() {
        // Those that are shown otherwise while nobody knows what they do (`quiet`).
        changed({ projects: [], chats: machine.lists.lists().chats.filter((chat) => quiet(chat) !== chat).map(({ id }) => id), goals: [], surfaces: [] });
        // What was asked of it meanwhile was refused.
        if (machine.isOn()) tell('projects', 'agents', 'settings', 'plan');
      },
      news: (topics) => topics.length > 0 && tell(...topics),
      sameAs: (core) => (core === self.id ? name : ([...all.values()].find((one) => one.id !== kept.id && one.kept.core === core)?.kept.name ?? null)),
    });
    all.set(kept.id, machine);
    return machine;
  }
  for (const kept of read(file)) void make(kept).connect();

  let last = Date.now();
  const clock = setInterval(() => {
    const woke = Date.now() - last > 3 * tickEvery;
    last = Date.now();
    for (const machine of all.values()) {
      machine.tick(woke);
      if (woke) machine.nudge();
    }
  }, tickEvery);
  clock.unref();

  const theOne = (id: string): FarMachine => find(id) ?? (() => { throw new Refusal(404, 'not-found', 'There is no such machine.'); })();

  /** What agents of this computer do over there would lose its hands in the middle. */
  function insistOnRest(id: string): void {
    const chats = far.busyOn(id);
    if (chats.length > 0) throw new Refusal(409, 'busy', `Agents are at work in ${theOne(id).kept.name}. Stop them first: ${chats.join(', ')}`, { chats });
  }

  const placeOf = async (host: string): Promise<string> => (await ssh.resolve(targetOf(host)!)).place;

  async function add(host: string): Promise<Machine> {
    const target = targetOf(host);
    if (!target) throw new Refusal(400, 'no-host', 'This is no name ssh can go to. It looks like studio, or like person@studio.example:22.');
    if (all.size >= most) throw new Refusal(409, 'too-many', `There are ${most} machines already.`);
    const mine = await placeOf(host).catch((error) => {
      throw error instanceof Trouble ? new Refusal(409, 'no-ssh', error.message) : error;
    });
    // Two names of the config can lead to one place. What only the machine itself can tell comes out when it is reached (`twice`).
    const places = await Promise.all([...all.values()].map(async (one) => ({ name: one.kept.name, place: await placeOf(one.kept.host).catch(() => null) })));
    const same = places.find((one) => one.place === mine);
    if (same) throw new Refusal(409, 'twice', `${same.name} is this machine already.`, { name: same.name });
    const before = far.idBefore(mine);
    const machine = make({ id: before && !all.has(before) ? before : newId(), host: host.trim(), name: target.host, seenAt: null, token: null, device: null, core: null, puts: null, distro: null, way: null });
    keep();
    tell('machines');
    void machine.connect();
    return machine.line();
  }

  const routes: Route[] = [
    { method: 'GET', path: '/api/self', for: 'device', run: () => ({ body: self }) },
    {
      method: 'GET', path: '/api/machines', for: 'device',
      run() {
        // Whoever opens this list looks.
        const taken = new Set([...all.values()].map((one) => one.kept.host));
        return { body: { machines: [...all.values()].map((one) => one.line()), hosts: hostsIn(sshConfig ?? undefined).filter((host) => !taken.has(host)), version: self.version } };
      },
    },
    { method: 'POST', path: '/api/machines', for: 'device', run: async ({ body }) => ({ body: { machine: await add(check(MachineAddWishSchema, body).host) } }) },
    {
      method: 'POST', path: '/api/machines/:id', for: 'device',
      async run({ params, body }) {
        const machine = theOne(params.id!);
        const wish = check(MachineWishSchema, body);
        if (wish.do === 'again') machine.again();
        else if (wish.do === 'trust') machine.trust(wish.fingerprint);
        else if (wish.do === 'put') machine.put();
        else if (wish.do === 'distro') machine.pick(wish.distro);
        else if (wish.do === 'came-back') await machine.signIns.visit(wish.address);
        else if (wish.do === 'way') {
          insistOnRest(machine.id);
          machine.choose(wish.way);
          // Those of the way before leave the list, and those of this one come back.
          changed(far.idsOf(machine.id));
          changed(machine.lists.all());
        }
        else machine.rename(wish.name);
        return { body: { machine: machine.line() } };
      },
    },
    {
      method: 'DELETE', path: '/api/machines/:id', for: 'device',
      async run({ params }) {
        const machine = theOne(params.id!);
        insistOnRest(machine.id);
        await placeOf(machine.kept.host).then((place) => far.remember(machine.id, place), () => {});
        all.delete(machine.id);
        keep();
        through.drop(machine.id);
        await machine.takeOff();
        changed(machine.lists.all());
        changed(far.idsOf(machine.id));
        tell('machines');
        return {};
      },
    },
  ];

  const elsewhere: Elsewhere = {
    hear(page, frame) {
      if (frame.type === 'visible' && frame.visible) for (const machine of all.values()) machine.nudge();
      return through.hear(page, frame);
    },
    leave: through.leave,
  };

  const farLists = (asKnown: boolean, which?: Which): Lists =>
    [...all.values()].filter(({ kept }) => kept.way !== 'ssh').reduce<Lists>((sum, machine) => {
      const its = machine.lists.lists(which);
      return bothOf(sum, asKnown || machine.isOn() ? its : { ...its, chats: its.chats.map(quiet) });
    }, { projects: [], chats: [], goals: [], surfaces: [] });

  return {
    routes,
    lines: { '/live/shells': farShells(find) },
    through: elsewhere,
    onChange: far.onChange,
    passOn: passOn(find, handsDoor(far)),
    /** Their projects, chats and goals among ours, for those who show them; `asKnown`: those of a machine that is away as they were last. */
    among: (ports: Ports, asKnown = false): Ports => ({
      ...ports,
      lists: (which) => bothOf(far.asSeen(ports.lists(which)), farLists(asKnown, which)),
      firstLists: () => joined(far.asSeen(ports.firstLists()), partsOf(farLists(asKnown)).first(Date.now())),
      olderLists: (part, after) => joined(far.asSeen(ports.olderLists(part, after)), partsOf(farLists(asKnown)).older(part, after)),
      listsAround: (...ids) => bothOf(far.asSeen(ports.listsAround(...ids)), partsOf(farLists(asKnown)).around(...ids)),
      onChange(listener) {
        const stop = ports.onChange(listener);
        changes.add(listener);
        return () => (stop(), void changes.delete(listener));
      },
      onNews(listener) {
        const stop = ports.onNews?.(listener);
        news.add(listener);
        return () => (stop?.(), void news.delete(listener));
      },
    }),
    close(): void {
      clearInterval(clock);
      for (const machine of all.values()) machine.close();
    },
  };
}

/** A chat on a machine nobody reaches: what it did last is no news of what it does now, and nobody can answer it. */
function quiet(chat: ChatLine): ChatLine {
  const isStill = chat.state !== 'working' && chat.state !== 'asking' && chat.background.length === 0 && chat.warmUntil === null;
  return isStill ? chat : { ...chat, state: chat.state === 'lost' ? 'lost' : 'resting', doing: null, since: null, background: [], warmUntil: null };
}

function read(file: string): Kept[] {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const kept = z.array(KeptSchema).safeParse(JSON.parse(text));
  if (kept.success) return kept.data;
  // Never written over unseen: the tokens in it are the only way in.
  throw new Error(`${file} cannot be read: ${faultsIn(kept.error)[0]}`);
}
