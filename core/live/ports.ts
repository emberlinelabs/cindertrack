import type { Shows } from '../screen/shows.ts';
import type { Cursor, Item } from '../../protocol/items.ts';
import type { Brought } from '../goals/landed.ts';
import type { Deed, Edit } from '../store/deeds.ts';
import type { Action, ChatLine, ListPart, Page, ProjectLine, Spot, Topic } from '../../protocol/wire.ts';
import type { Lodgers } from '../../protocol/git.ts';
import type { GoalLine } from '../../protocol/goals.ts';
import type { SurfaceLine } from '../../protocol/surfaces.ts';
import type { Surfaces } from '../surfaces/surfaces.ts';

/** What the door needs from the rest of the core, and nothing more. */

export interface Lists {
  projects: ProjectLine[];
  chats: ChatLine[];
  goals: GoalLine[];
  surfaces: SurfaceLine[];
}
/** Ids of lines. */
export type Which = Record<keyof Lists, string[]>;

/** What one transaction changed. `grown` is text at the end of rows, `itemIds` are rows to be read again. */
export interface Change extends Which {
  rows: { chatId: string; epoch: number; itemIds: string[]; grown: { itemId: string; at: number; add: string }[] }[];
}

export interface Device {
  id: string;
  name: string;
  /** Never the token itself. */
  tokenHash: string;
  /** Of a page in a browser: what it keeps besides its cookie, to prove itself with. Null: a program, or a page that has none yet. */
  pageKey: string | null;
  createdAt: number;
  seenAt: number;
}

/** What a browser gives when it agrees to be rung. */
export interface PushSubscription {
  endpoint: string;
  /** `origin`: the address this device came in at; left out by a page of before. */
  keys: { p256dh: string; auth: string; origin?: string };
}

/** Who did it, for "answered by". */
export interface By {
  deviceId: string;
  name: string;
}

export interface Ports {
  /** All lines, or only those of `which`; one that is gone is left out. */
  lists(which?: Which): Lists;
  /** The projects alone, and the chats that may be at work: for what is asked again and again, however many chats and goals there are. */
  projects(): Lists['projects'];
  living(): Lists['chats'];
  /** What a page begins with, small however many chats there are: who waits and works, what was last, what was marked. `next`: behind it come older ones. */
  firstLists(): Lists & { next: Spot | null };
  olderLists(part: ListPart, after: Spot | null): Lists & { next: Spot | null };
  /** These, with what a page draws around them: whose helpers they are, their own helpers and goals. */
  listsAround(chats: string[], goals: string[], surfaces: string[]): Lists;
  /** Null, here and below: there is no such chat. */
  cursor(chatId: string): Cursor | null;
  rowsSince(chatId: string, cursor: Cursor | null): { reset: boolean; items: Item[]; cursor: Cursor } | null;
  /** These rows as they are now; one that is not there is left out. */
  rowsOf(chatId: string, itemIds: string[]): Item[];
  /** `before` null: the last ones, and behind them the questions still open that are older. */
  olderRows(chatId: string, before: number | null, limit: number): Page | null;
  /** Before the rows of a chat are read: one that came with its session alone gets them now. Never throws. Not there: all chats have theirs. */
  bring?(chatId: string): Promise<void>;
  /** When the usage limit that holds this chat ends, null when nobody knows. */
  limitEnds(chatId: string): number | null;
  /** What agents put before the person, for the windows that are open. Not there: they show nothing by themselves. */
  shows?: Pick<Shows, 'look' | 'leave' | 'heard'>;
  /** The files that chats of this folder were seen to change since a time. */
  deeds(folder: string, since: number): Deed[];
  /** The branch that the one in this folder was cut from, and the chat it was cut for; null where no chat says so. */
  cutFrom(folder: string): { branch: string; chatId: string } | null;
  /** What the goals of a project brought, round by round. */
  brought(projectId: string): Brought[];
  /** The edits of files of this name in any chat, the newest first. */
  edits(name: string): Edit[];
  /** Who works in a folder; and that it is gone, for those that were put away. */
  lodgers: { of(folder: string): Lodgers; moveOut(folder: string): void };
  /** Called after the commit. Gives back what takes the listener off again. */
  onChange(listener: (change: Change) => void): () => void;
  /** Called when an answer of one of these routes has become another one. */
  onNews?(listener: (topics: Topic[]) => void): () => void;
  /** Throws an error with `code` and `text` when it cannot be done. */
  /** `id`: what the page sent it with; the same again does nothing more. */
  act(action: Action, by: By, id?: string): Promise<void>;
  /** Somebody looks at a page just now. */
  isThere?(): void;
  /** What agents draw; left out where they cannot. */
  surfaces?: Pick<Surfaces, 'watch' | 'look' | 'leave' | 'page' | 'picture' | 'versions' | 'saved' | 'growingLines' | 'onGrowing'>;
  devices: {
    add(device: Device): void;
    change(id: string, part: Partial<Pick<Device, 'name' | 'seenAt' | 'pageKey'>>): boolean;
    byTokenHash(tokenHash: string): Device | null;
    list(): Device[];
    /** Its subscriptions go with it. */
    remove(id: string): boolean;
  };
  subscriptions: {
    /** An endpoint that is there already belongs to `deviceId` from now on. */
    add(deviceId: string, subscription: PushSubscription, at: number): void;
    list(): (PushSubscription & { deviceId: string })[];
    remove(endpoint: string): boolean;
  };
  settings: {
    /** Null: not set. Whoever reads a value checks it: an older version may have written it. */
    get(name: string): unknown;
    set(name: string, value: unknown): void;
  };
}
