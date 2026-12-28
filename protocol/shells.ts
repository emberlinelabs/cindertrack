import { z } from 'zod';

import { typed } from './tagged.ts';
import { ErrorSchema } from './wire.ts';

/** What a list shows of a shell. */
export const ShellLineSchema = z.object({
  id: z.string(),
  /** Null: it belongs to no project and began in the person's home folder. */
  projectId: z.string().nullable(),
  name: z.string(),
  folder: z.string(),
  byAgent: z.boolean(),
  /** An agent of a chat runs in it in the place of a shell. It goes on with its chat, never by "again". */
  isAgent: z.boolean().optional(),
  /** The chat that goes on in it and in the talk at once (`Abilities.sharesTerminal`). */
  chatId: z.string().optional(),
  /** `lost`: it was running when the computer, or the process that owns the shells, went down. */
  state: z.enum(['running', 'ended', 'lost']),
  exitCode: z.number().nullable(),
  /** What runs in it, null when it waits for a command. */
  program: z.string().nullable(),
  /** What the program calls itself; written by the program, not to be trusted. */
  title: z.string(),
  /** It printed something since a window last showed it. */
  unseen: z.boolean(),
  cols: z.number().int(),
  rows: z.number().int(),
  createdAt: z.number(),
  /** Of the program it began with, while that runs. */
  pid: z.number().int().optional(),
});
export type ShellLine = z.infer<typeof ShellLineSchema>;
export type ShellState = Pick<ShellLine, 'state' | 'exitCode'>;

/** A program of a folder that waits for others to call. `everywhere`: also from another device, not only on this computer. */
export interface Listening {
  port: number;
  program: string;
  everywhere: boolean;
  /** To stop just this one. Left out: an agent, or nothing that is stopped from here. */
  pid?: number;
}
export interface SavedCommand {
  name: string;
  line: string;
  shortcut?: string;
  /** The person's own, there in every project. */
  own?: true;
  /** Of one that came with the project. It runs only once the person has agreed to just this one (`trust.ts`). */
  id?: string;
  agreed?: boolean;
}
/** `wrong`: the names or numbers of those that are not used, or the file itself. */
/** Words for the chat, said again with one press. */
export interface SavedPrompt {
  name: string;
  text: string;
  /** They go at once, and not into the box first. */
  send?: true;
  shortcut?: string;
  own?: true;
}
export interface SavedCommands {
  /** Apart from the commands, so that nobody who does not know of them runs one in a shell. Left out: there is none. */
  prompts?: SavedPrompt[];
  commands: SavedCommand[];
  wrong: string[];
}

/** One that `.claude/launch.json` of a folder names. */
export interface DevServer {
  name: string;
  /** What is typed for it, at the port the file wants. */
  line: string;
  /** Where it is, or would be. */
  port: number;
  /** `ended`: its terminal is still there and says why. */
  state: 'off' | 'starting' | 'up' | 'ended';
  /** The terminal it runs in, or ran in. */
  shell?: string;
  /** It runs only once the person has agreed to just this one (`trust.ts`). */
  id: string;
  agreed: boolean;
}
/** `GET /api/projects/:id/servers`, with `?chat=` for the folder that chat works in; `POST` answers with the same. */
export interface DevServers {
  servers: DevServer[];
  /** The names or numbers of those that are not used, or the file itself. */
  wrong: string[];
}
export const DevServerWishSchema = z.object({ name: z.string(), go: z.enum(['start', 'stop']) });

/** How far a window has read. `run` is another one when the bytes are counted anew. */
export const ShellPlaceSchema = z.object({ run: z.string(), at: z.number().int().nonnegative() });
export type ShellPlace = z.infer<typeof ShellPlaceSchema>;

const side = z.number().int().min(2).max(1000);

/**
 * What a window says on `/shells/<id>`, beside binary frames, which are keys. `join` comes first; on `/shells`, the line that tells the
 * list of all shells, it is the only word.
 */
export const ShellAskSchema = z.discriminatedUnion('type', [
  /** A browser is known by its cookie, a program puts its token here. */
  typed('join', {
    token: z.string().optional(),
    after: ShellPlaceSchema.nullable(),
    /** This window led before its line broke. It leads again unless another was used since. */
    led: z.boolean().optional(),
  }),
  /** What fits into this window. It counts only while this window leads. */
  typed('size', { cols: side, rows: side }),
  /** A hand is on this window: it leads from now on. Keys say so too. */
  typed('use', {}),
  /** Everything up to here is drawn. A program that prints is stopped while a window has not drawn 512 KB; one that draws nothing for 10 s is shut out. */
  typed('read', { at: z.number().int().nonnegative() }),
  /** Puts right what a program that died left behind (mouse, second screen, hidden cursor); what was printed stays. */
  typed('mend', {}),
  /** Forgets what was printed, in all windows. */
  typed('clear', {}),
]);
export type ShellAsk = z.infer<typeof ShellAskSchema>;

/** What a window hears, beside binary frames, which are output. */
export type ShellTell =
  /**
   * The bytes that follow count from `at`, and those before `now` were printed before this window came: questions of programs in them were
   * answered long ago. `reset`: throw away what is drawn and write `modes` first.
   */
  | { type: 'joined'; run: string; at: number; now: number; reset: boolean; modes: string }
  /** `leads`: this window's size is the one that counts. */
  | { type: 'size'; cols: number; rows: number; leads: boolean }
  | { type: 'title'; title: string }
  | ({ type: 'state' } & ShellState)
  | { type: 'shells'; shells: ShellLine[] }
  /** Always followed by a close. */
  | { type: 'bye'; error: z.infer<typeof ErrorSchema> };
