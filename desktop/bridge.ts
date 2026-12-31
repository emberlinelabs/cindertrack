import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import path from 'node:path';
import { z } from 'zod';
import type { AppUpdate } from '../web/frame/desktop.ts';
import { isOwn, isScreen } from './links.ts';
import type { Wish } from './update.ts';

const NoteSchema = z.object({ title: z.string().max(200), body: z.string().max(500), place: z.string().max(500).regex(/^\/(?!\/)/).optional() });
const CountSchema = z.number().int().min(0).max(100_000);
const WishSchema: z.ZodType<Wish | undefined> = z.enum(['fetch', 'restart', 'by-itself', 'by-hand']).optional();
const PathSchema = z.string().min(1).max(4096).refine((one) => path.isAbsolute(one) && !one.includes('\0'));
/** Only a screen of an agent: what is opened gets a code that signs the browser in. */
const ScreenSchema = z.string().refine(isScreen);

export interface Acts {
  signIn(): Promise<string>;
  notify(note: z.infer<typeof NoteSchema>): void;
  count(count: number): void;
  /** Whether this app rings by itself. With a word it is changed; answers how it stands then. */
  rings(on?: boolean): boolean;
  /** Null: this app cannot bring a newer version by itself. */
  update(wish?: Wish): Promise<AppUpdate | null>;
  openFolder(path: string): void;
  openInBrowser(place: string): Promise<void>;
  chooseFolder(): Promise<string | null>;
}

/** Only the page of the core itself is heard, in the main frame of our window: neither a page of an agent within it nor any other. */
export function answerBridge(ipc: Pick<IpcMain, 'handle'>, parts: { core(): string | null; isOurs(event: IpcMainInvokeEvent): boolean; acts: Acts }): void {
  const { core, isOurs, acts } = parts;
  function on<T>(name: string, schema: z.ZodType<T>, act: (given: T) => unknown): void {
    ipc.handle(name, (event, given) => {
      const address = core();
      const frame = event.senderFrame;
      if (!address || !frame || frame.parent !== null || !isOurs(event) || !isOwn(frame.url, address)) throw new Error('Only CinderTrack itself may ask for this.');
      return act(schema.parse(given));
    });
  }
  on('sign-in', z.undefined(), acts.signIn);
  on('notify', NoteSchema, acts.notify);
  on('rings', z.boolean().optional(), acts.rings);
  on('count', CountSchema, acts.count);
  on('update', WishSchema, acts.update);
  on('open-folder', PathSchema, acts.openFolder);
  on('open-in-browser', ScreenSchema, acts.openInBrowser);
  on('choose-folder', z.undefined(), acts.chooseFolder);
}
