import { z } from 'zod';

import { typed } from './tagged.ts';

/** What the core and a page say to each other about the browser and the simulator. The pictures are binary: four bytes with the length of the words, the words (`PictureWords`) as JSON, the JPEG. */

const at = { x: z.number(), y: z.number() };
/** What a hand can do in a window. Places are in the points of the page, as `PictureWords` tells them. */
export const HandSchema = z.discriminatedUnion('type', [
  typed('move', at),
  typed('press', { ...at, down: z.boolean(), button: z.enum(['left', 'middle', 'right']).default('left'), clicks: z.number().int().min(1).max(3).default(1) }),
  typed('wheel', { ...at, dx: z.number(), dy: z.number() }),
  typed('touch', { how: z.enum(['start', 'move', 'end', 'cancel']), points: z.array(z.object({ ...at, id: z.number().int() })).max(10) }),
  /** `key` as a browser names it: "a", "Enter", "ArrowLeft", "Shift". `ControlOrMeta` is the one this computer has for its commands. */
  typed('key', { down: z.boolean(), key: z.string().min(1).max(40) }),
  /** Words as they are, also those an input method ends with. */
  typed('text', { text: z.string().max(1_000_000) }),
  typed('paste', { text: z.string().max(1_000_000) }),
  /** What an input method has so far; empty: it was given up. */
  typed('compose', { text: z.string().max(10_000) }),
  /** Takes this line of the list that `chooses` told of. */
  typed('choose', { index: z.number().int().nonnegative() }),
]);
export type Hand = z.infer<typeof HandSchema>;

/** How large a page is. */
export const SizeSchema = z.object({
  width: z.number().int().min(200).max(3000),
  height: z.number().int().min(200).max(3000),
  /** Dots for each point, on the screen of who looks. */
  density: z.number().min(1).max(2),
  /** The page is told that it is on a phone. */
  phone: z.boolean(),
});
export type Size = z.infer<typeof SizeSchema>;

/** Screen to core on `/live/browser?chat=<id>`, one JSON a message. */
export const EyeSchema = z.discriminatedUnion('type', [
  /** Look at this window from now on, or at none. */
  typed('look', { window: z.number().int().nullable() }),
  /** The last picture stands on the screen: the next one may come. */
  typed('got', {}),
  /** How large the page is to be, and how many dots of the screen a point has. */
  typed('size', SizeSchema.shape),
  /** What stands there? The answer is `under`. */
  typed('point', at),
]);
export const FromScreenSchema = z.union([EyeSchema, HandSchema]);
export type FromScreen = z.input<typeof FromScreenSchema>;

export interface PagePlace {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** A thing on a page, as somebody pointed at it. All its words are the page's own. */
export interface Thing {
  role: string;
  name: string;
  text: string;
  selector: string;
  /** In the window, in the points a hand is told in. */
  place: PagePlace;
  styles: Record<string, string>;
}
/** `n` counts the pictures; width and height are those of the page, in the points a hand is told in, and not of the picture. */
export interface PictureWords {
  n: number;
  /** Which window it is of. Not there: an older core, or a simulator, which has one. */
  window?: number;
  width: number;
  height: number;
}

/** What went wrong on a page since it was opened. Its words are the page's own. */
export interface Fault {
  id: number;
  kind: 'console' | 'error' | 'answer' | 'failed';
  text: string;
}
/** What the agent did last in a window of its own. */
export interface AgentHand {
  act: 'open' | 'look' | 'press' | 'type';
  /** What it was done to, in the page's own words. */
  name: string;
  /** Where that stood; null: nowhere, or not known. */
  place: PagePlace | null;
  at: number;
  isOver: boolean;
}
/** What a list shows of a window. Title and address are the page's own. */
export interface WindowLine {
  id: number;
  /** Who opened it. An agent sees only its own. */
  by: 'agent' | 'person';
  address: string;
  title: string;
  loading: boolean;
  back: boolean;
  forward: boolean;
  size: Size;
  /** The person took it from the agent, which cannot do anything in it until it is given back. */
  taken: boolean;
  hand: AgentHand | null;
  faults: Fault[];
}
/** A file a page wants to hand over. It is kept only when the person says so. */
export interface DownloadLine {
  id: string;
  window: number;
  name: string;
  address: string;
}
/** A host an agent, or a page it opened, was kept from. `where`: a program on this computer that is not of the project, or another computer in the home network. */
export interface RefusedHost {
  host: string;
  where: 'here' | 'inside';
}

/** What has happened that nobody asked for. `text` says the same in English, for the agent. */
export type SaidCode =
  | 'alert' | 'question' | 'wish' | 'file' | 'crash' | 'most-windows' | 'pages-windows' | 'opened' | 'rest' | 'ended' | 'stopping' | 'download' | 'downloads' | 'saved' | 'kept-from' | 'taken' | 'given' | 'allowed';

/** Core to screen, one JSON a message. */
export type ToScreen =
  | { type: 'windows'; windows: WindowLine[]; downloads: DownloadLine[]; refused: RefusedHost[] }
  /** `what`: the words, the name or the file it is about. */
  | { type: 'said'; code: SaidCode; what: string; text: string }
  | { type: 'under'; thing: Pick<Thing, 'role' | 'name' | 'place'> | null }
  /** A list of the page was opened, which Chrome draws outside of the picture. Null: it is gone. */
  | { type: 'chooses'; list: { lines: { text: string; off: boolean }[]; at: number; place: PagePlace } | null };

/** What the person set for a project: `GET` and `POST /api/browser/projects/<id>`. */
export const BrowserOwnSchema = z.object({ allowed: z.array(z.string()), keepsCookies: z.boolean(), forAgents: z.boolean(), /** Agents look at what they changed. A core of before does not say it. */ looks: z.boolean().default(false) });
export type BrowserOwn = z.infer<typeof BrowserOwnSchema>;

// ---- The simulator

export const DeviceLineSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Such as "iOS 27.0". */
  system: z.string(),
  state: z.enum(['on', 'off', 'changing']),
  /** It was started from in here: only then it is shut down from in here. */
  ours: z.boolean(),
});
export type DeviceLine = z.infer<typeof DeviceLineSchema>;
/** `GET /api/simulator`. `why`: there is none, and this is the reason. */
export const DevicesSchema = z.object({ devices: z.array(DeviceLineSchema), why: z.string().nullable(), /** There is a program for the hands; without it `noHands` says how to get one. */ touch: z.boolean().optional(), noHands: z.string().optional() });
/** `GET /api/simulator/there`: whether this computer could have one, found out without starting anything. */
export const SimulatorThereSchema = z.object({ there: z.boolean() });
