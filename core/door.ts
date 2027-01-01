import type { AskOnce } from './chats/ask-once.ts';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { IncomingMessage, RequestListener, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import type { World } from './agent-files/places.ts';
import { agentFileRoutes } from './agent-files/routes.ts';
import { apiRoutes } from './api.ts';
import type { Keys as ProgramKeys } from './api/keys.ts';
import { createDevices } from './auth/devices.ts';
import { createGate, isOverheard } from './auth/gate.ts';
import { createKnocks } from './auth/knocks.ts';
import { createPairing } from './auth/pairing.ts';
import { createReach, type Run } from './auth/reach.ts';
import { createWifi, type Network } from './auth/wifi.ts';
import { groundsOfOwner, type Grounds } from './files/grounds.ts';
import { createLooks } from './files/looks.ts';
import { createRooms } from './files/rooms.ts';
import { filesRoutes } from './files/routes.ts';
import { createWatch } from './files/watch.ts';
import { createHeard } from './git/heard.ts';
import { gitRoutes } from './git/routes.ts';
import { answerHttp, type Route } from './http.ts';
import type { Topic } from '../protocol/wire.ts';
import type { Ports } from './live/ports.ts';
import type { Machines } from './machines/machines.ts';
import type { PassPeople } from './people/people.ts';
import { createBell, type Word } from './push/bell.ts';
import { root } from './programs.ts';
import type { Keys } from './push/keys.ts';
import { pushRoutes } from './push/routes.ts';
import { createSender, type Post } from './push/send.ts';
import { createShellLines, shellRoutes } from './shells/door.ts';
import type { Shells } from './shells/shells.ts';
import { agentCommandRoutes, runSeenIn } from './sign-in.ts';
import { looseRoutes } from './surfaces/loose.ts';
import { surfaceRoutes } from './surfaces/routes.ts';
import type { TrustOf } from './trust.ts';
import { createLive, type SideLine } from './ws.ts';

/** So many answers and lines strangers have at once over the address that is open to the internet: some pages that load, and no more. */
const mostStrangers = 100;

/** What other parts of the core answer, such as the browser: addresses under `/api`, and lines beside `/live`. */
export interface More {
  routes: Route[];
  lines?: Record<string, SideLine>;
  /** Lets programs outside in by their keys. */
  programs?: Pick<ProgramKeys, 'letIn'>;
  git?: Parameters<typeof gitRoutes>[0]['more'];
  /** Is given the way to the person once there is one: rings on their devices, and whether they have a chat before them. */
  toPerson?(way: { ring(word: Word): void; sees(chatId: string): boolean }): void;
}

/** Everything through which somebody gets to the core, on a server that listens already: before that its port is not known. */
export function createDoor(parts: {
  http: Server;
  ports: Ports;
  keys: Keys;
  shells: Shells;
  /** What the screens ask for besides (`services.ts`). */
  services?: { routes: Route[]; agents?: Parameters<typeof agentCommandRoutes>[0] };
  /** The folder with our own data. */
  home: string;
  /** Tells the pages that an answer is another now. */
  news?(...topics: Topic[]): void;
  /** Whose agents' files can be seen and changed. Left out, there is no way to them. */
  person?: Pick<World, 'home' | 'environment' | 'environmentOf' | 'signedIn' | 'heard' | 'ownPlaces' | 'agentsOf'>;
  /** What the person agreed to of what their projects bring along. */
  trust?: Pick<TrustOf, 'agreed' | 'byHand' | 'letsLoad'>;
  /** Asks the agent of a chat something beside the chat. */
  askOnce?: AskOnce;
  /** Puts something into the system's bin and says whether it did. */
  systemBin?: (real: string) => Promise<boolean>;
  /** Opens a file in the program the person chose. */
  openIn?: (real: string, line: number, isShown: boolean, program?: string) => Promise<void>;
  /** For tests. */
  mostUpload?: number;
  /** Answers what agents in terminals send to `/mcp`, and lets nobody else in. Those with a runner have a door of its own. */
  agents?: RequestListener;
  addresses?: string[];
  webFolder?: string;
  run?: Run;
  /** For tests: the network this computer is in. */
  networkNow?: () => Promise<Network | null>;
  post?: Post;
  more?: More;
  /** The other computers with a CinderTrack of their own. */
  machines?: Machines;
  /** The people who were invited: whatever comes from a device of theirs goes to their own core, before anything here looks at it. */
  people?: PassPeople;
  /** Of an invited person's core: it stands behind the door of the owner's and is reached through that alone. */
  behind?: {
    /** Of the door before it. */
    port: number;
    /** Where a phone reaches that, null when it cannot. */
    phone(): string | null;
    mark: string;
    /** Hears of every code, by its first half. */
    made(name: string, until: number): void;
    /** Whether they may open a terminal of their own. */
    terminal: boolean;
  };
  /** The folders this core may open; left out, those of an owner. */
  grounds?: Grounds;
}) {
  const { http, ports, keys, shells, services, news = () => {}, home, person, trust, askOnce, systemBin, openIn, mostUpload, agents, addresses = [], webFolder = path.join(root, 'web/dist'), run, networkNow, post, more, machines, people, behind, grounds = groundsOfOwner(home) } = parts;
  const { port } = behind ?? (http.address() as AddressInfo);
  const secret = randomBytes(32).toString('base64url');
  // Browsers keep one jar for all ports of a computer: two cores would sign each other's pages out.
  const cookie = `cindertrack-${port}`;
  const hasTerminal = behind?.terminal ?? true;

  const devices = createDevices(ports.devices, behind?.mark);
  const pairing = createPairing({ made: behind?.made });
  devices.onGone(pairing.endThoseOf);
  // The way for phones is the owner's to open and close.
  const knocks = behind ? undefined : createKnocks({ settings: ports.settings, pairing, devices, news: () => news('knocks') });
  /** What goes to somebody from far now: Tailscale leaves it running when its address is closed. Not the sockets, for it sends what is near over the same ones. */
  const farAnswers = new Map<ServerResponse | Duplex, { isStranger: boolean }>();
  const reach = behind ? { address: behind.phone, isOpen: () => false } : createReach({
    settings: ports.settings, port, run, moved: people?.phoneIs,
    shut() {
      for (const answer of farAnswers.keys()) answer.destroy();
      knocks?.endAll();
    },
  });
  people?.phoneIs(reach.address());
  const wifi = behind ? undefined : createWifi({ settings: ports.settings, http, port, networkNow });
  const always = [...['127.0.0.1', 'localhost', '[::1]'].map((name) => `http://${name}:${port}`), ...addresses];
  const gate = createGate({
    devices,
    addresses: () => {
      const phone = reach.address();
      return phone ? [...always, phone] : always;
    },
    wifi: wifi?.address,
    phone: () => ({ address: reach.address(), isOpen: reach.isOpen() }),
    secret,
    cookie,
  });
  const rooms = createRooms({ ports, home, grounds });
  const heard = createHeard();
  /** The lines of who belongs here. */
  const lines = new EventEmitter<{ upgrade: [IncomingMessage, Duplex, Buffer] }>();
  /** Notes what comes from far. False: there is no room for one more stranger. Who is signed in is not counted, so a crowd at the door keeps none of them out. */
  function mayStay(request: IncomingMessage, answer: ServerResponse | Duplex): boolean {
    if (!gate.isFar(request)) return true;
    const isStranger = !gate.isKnown(request);
    if (isStranger && [...farAnswers.values()].filter((one) => one.isStranger).length >= mostStrangers) return void answer.destroy(), false;
    farAnswers.set(answer, { isStranger });
    answer.once('close', () => farAnswers.delete(answer));
    return true;
  }
  /** Over Wi-Fi and from far come the owner's own pages alone, and all of them past the gate: no guest and no agent. */
  const isOwnersOnly = (request: IncomingMessage): boolean => gate.isFar(request) || isOverheard(request);
  http.on('upgrade', (request, socket, head) => void (!mayStay(request, socket) || (!isOwnersOnly(request) && people?.line(request, socket, head, cookie)) || lines.emit('upgrade', request, socket, head)));
  // Only what is shown and what rings knows of other machines. Whatever opens a folder or a file gets `ports`, and finds nothing of theirs there.
  const beside = { ...more?.lines, ...machines?.lines };
  const live = createLive({ http: lines, gate, devices, ports: machines?.among(ports) ?? ports, elsewhere: machines?.through, looks: createLooks(rooms, createWatch(), heard.hear, machines?.onChange), beside });
  const shellLines = createShellLines({ http: lines, gate, devices, ports, shells });
  const sender = createSender({ keys, subscriptions: ports.subscriptions, post });
  const bell = createBell({ ports: machines?.among(ports, true) ?? ports, screens: live.screens, sender });
  more?.toPerson?.({ ring: bell.tell, sees: (chatId) => live.screens().some((screen) => screen.visible && screen.chatId === chatId) });
  const projectFolder = (id: string) => ports.lists({ projects: [id], chats: [], goals: [], surfaces: [] }).projects[0]?.path ?? null;
  const routes = [
    ...apiRoutes({ ports, devices, pairing, reach, wifi, live, cookie, gate, knocks, letInElsewhere: people?.pair }),
    ...pushRoutes({ ports, bell, sender, publicKey: keys.publicKey }),
    ...shellRoutes(shells, rooms, home, hasTerminal, trust?.agreed),
    ...filesRoutes({ rooms, home, systemBin, openIn, mostUpload }),
    ...gitRoutes({ ports, grounds, askOnce, acted: heard.acted, more: more?.git }),
    ...(person ? agentFileRoutes({ world: { ...person, data: home, projectFolder, projects: () => ports.projects().map(({ id }) => id) }, trust, runSeen: runSeenIn(shells, hasTerminal) }) : []),
    ...(ports.surfaces ? surfaceRoutes(ports.surfaces) : []),
    ...looseRoutes(),
    ...(more?.routes ?? []),
    ...(services?.routes ?? []),
    ...(services?.agents ? agentCommandRoutes(services.agents, shells, hasTerminal) : []),
    ...(machines?.routes ?? []),
    ...(people?.routes ?? []),
  ];
  const answer = answerHttp({ gate, devices, programs: more?.programs, routes, webFolder, passOn: machines?.passOn, letGo: (response) => void farAnswers.delete(response) });
  http.on('request', (request, response) => {
    if (!mayStay(request, response)) return;
    if (isOwnersOnly(request)) return answer(request, response);
    if (people?.answer(request, response, cookie)) return;
    const isAgent = agents && URL.parse(request.url ?? '', 'http://localhost')?.pathname === '/mcp';
    return isAgent ? agents(request, response) : answer(request, response);
  });

  return {
    routes,
    /** Every line it opens, one for each address. */
    lines: ['/live', '/shells', ...Object.keys(beside)],
    live,
    secret,
    /** A code that lets one more device in, made by nobody's device. */
    codeIn: (): string => pairing.make(null).code,
    /** Where a phone reaches this, null when it cannot. */
    phone: reach.address,
    /** The way in for this computer's own browser. */
    linkIn: (): string => `http://127.0.0.1:${port}/#in=${pairing.make(null).code}`,
    close(): void {
      bell.close();
      live.close();
      shellLines.close();
      wifi?.close();
      http.close();
    },
  };
}
