import { z } from 'zod';

/**
 * What stands on another machine keeps the id it has there, with the machine's own in front: `<machine>~<id>`. So one look at an id says where a
 * thing lives, and nothing over there can ever pass for something of this computer.
 */
const far = /^([a-z0-9]{12})~([a-zA-Z0-9_-]{1,64})$/;

/** The machine a thing lives on, null for this computer. */
export const machineOf = (id: string): string | null => far.exec(id)?.[1] ?? null;
/** The id a thing has where it lives. */
export const idThere = (id: string): string => far.exec(id)?.[2] ?? id;
export const farId = (machine: string, id: string): string => `${machine}~${id}`;
/** An id for something new that is to live where `beside` does. */
export const idBeside = (beside: string, id: string): string => {
  const machine = machineOf(beside);
  return machine === null ? id : farId(machine, id);
};

/**
 * `away`: out of reach, and tried again by itself. `stopped`: the machine is there, its CinderTrack was ended. `unknown-key`: waits for the person to
 * confirm the fingerprint. `not-let-in`: ssh gets in only with a prompt, which nobody would see. `no-app`: nothing there yet, waits for a yes.
 * `signed-out`: this computer was taken off over there. `twice`: it is a machine that is on the list already, or this computer itself.
 */
export const MachineStateSchema = z.enum([
  'connecting', 'on', 'away', 'stopped', 'unknown-key', 'changed-key', 'not-let-in', 'no-node', 'no-app', 'putting', 'other-protocol', 'signed-out', 'twice', 'failed',
]);
export type MachineState = z.infer<typeof MachineStateSchema>;

export const MachineSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** As ssh is told: a name of `~/.ssh/config`, or `person@host:port`. */
  host: z.string(),
  state: MachineStateSchema,
  /** For all but `on` and `connecting` the last time it was reached; null: never. */
  seenAt: z.number().nullable(),
  /** What ssh or the machine said, in their own words. */
  words: z.string(),
  /** Of the key the machine shows, while it waits for a yes. */
  fingerprint: z.string().nullable(),
  /** What is there, as far as it is known. */
  there: z.object({ version: z.string().nullable(), node: z.string().nullable() }).nullable(),
  /** The version this computer could put there, null when it has none to send or the same is there. */
  offers: z.string().nullable(),
});
export type Machine = z.infer<typeof MachineSchema>;

/** `GET /api/machines`. `hosts`: names of `~/.ssh/config` that are not on the list yet. */
export const MachinesSchema = z.object({ machines: z.array(MachineSchema), hosts: z.array(z.string()), version: z.string() });

/** `POST /api/machines`. Answers `{ machine }` at once; how it goes on is told by the topic `machines`. */
export const MachineAddWishSchema = z.object({ host: z.string().min(1).max(300) });
export const MachineAddedSchema = z.object({ machine: MachineSchema });

/**
 * `POST /api/machines/:id`. `trust` names the fingerprint the person saw, so that nothing else is agreed to. `put`: sends our version there and
 * starts it. `DELETE` takes the link off; nothing over there is touched.
 */
export const MachineWishSchema = z.discriminatedUnion('do', [
  z.object({ do: z.literal('again') }),
  z.object({ do: z.literal('trust'), fingerprint: z.string() }),
  z.object({ do: z.literal('put') }),
  z.object({ do: z.literal('name'), name: z.string().trim().min(1).max(60) }),
]);
export type MachineWish = z.infer<typeof MachineWishSchema>;
