import { createHash, createHmac } from 'node:crypto';
import { z } from 'zod';
import { newId } from '../../protocol/ids.ts';
import type { Knocks as Told } from '../../protocol/services.ts';
import type { Device, Ports } from '../live/ports.ts';
import { Refusal } from '../refusal.ts';
import type { Devices } from './devices.ts';
import { nameOf, type Pairing } from './pairing.ts';
import { twoWords } from './two-words.ts';

const minute = 60_000;
/** So long a question stands, and so long a yes waits for the device to come for it. */
const standsFor = 5 * minute;
/** A person reads the words of each. More at once would only be answered to be rid of them. */
const mostOpen = 3;
const mostWrong = 10;
const closesFor = 60 * minute;

const KnockSchema = z.object({
  id: z.string(),
  /** The hash of what the device that asks has made up and shows with every word: whoever reads this file cannot come in its place. */
  ticket: z.string(),
  name: z.string(),
  words: z.string(),
  /** The first half of its code, which nobody can use any more. */
  code: z.string(),
  until: z.number(),
  /** The device its code was made on, null for the computer itself. */
  madeBy: z.string().nullable(),
  answer: z.enum(['yes', 'no']).nullable(),
  /** What the device will be called once it is in. */
  deviceId: z.string(),
});
type Knock = z.infer<typeof KnockSchema>;
const KeptSchema = z.object({ knocks: z.array(KnockSchema), /** When a wrong code came, of the last hour. */ wrong: z.array(z.number()), closedUntil: z.number().nullable() });
const row = 'knocks';

/** What the device that asks is told. `waits`: for the person. */
export type Standing = { waits: { words: string; until: number } } | { device: Device; token: string; key: string };

export type Knocks = ReturnType<typeof createKnocks>;

/**
 * Who comes in over the address that is open to the internet. There a good code only asks: the new device shows two words, and one that is in, or
 * the computer itself, says yes or no to these words. All of it is on disk before anybody is told, so a core that is killed in between knows it again.
 */
export function createKnocks({ settings, pairing, devices, news = () => {} }: { settings: Ports['settings']; pairing: Pick<Pairing, 'spend'>; devices: Devices; /** Hears that the questions are others now. */ news?(): void }) {
  function read() {
    const now = Date.now();
    const kept = KeptSchema.safeParse(settings.get(row)).data ?? { knocks: [], wrong: [], closedUntil: null };
    return {
      knocks: kept.knocks.filter(({ until }) => until > now),
      wrong: kept.wrong.filter((at) => at > now - closesFor),
      closedUntil: kept.closedUntil !== null && kept.closedUntil > now ? kept.closedUntil : null,
    };
  }
  function keep(change: Partial<ReturnType<typeof read>>): void {
    settings.set(row, { ...read(), ...change });
    news();
  }
  const isOpen = ({ answer }: Knock) => answer === null;
  function dropAllBut(stays: (knock: Knock) => boolean): void {
    const { knocks } = read();
    if (!knocks.every(stays)) keep({ knocks: knocks.filter(stays) });
  }

  function standingOf(knock: Knock, ticket: string): Standing {
    if (knock.answer === 'no') throw new Refusal(403, 'refused', 'You were not let in.');
    if (knock.answer === null) return { waits: { words: knock.words, until: knock.until } };
    // Out of the ticket, so that whoever asks again because an answer was lost gets the same, and nothing of it has to be kept here.
    const [token, key] = ['token', 'key'].map((what) => createHmac('sha256', ticket).update(what).digest('base64url')) as [string, string];
    return { device: devices.holderOf(token) ?? devices.add(knock.name, true, key, { id: knock.deviceId, token }).device, token, key };
  }

  // Whoever was signed out is not let in by a question that is still there, neither theirs nor one of their codes.
  devices.onGone((id) => dropAllBut(({ madeBy, deviceId }) => madeBy !== id && deviceId !== id));

  return {
    /** How it stands for the device with this ticket, or a new question for a good code. */
    knock({ code, ticket, name }: { code: string | undefined; ticket: string; name: string }): Standing {
      const { knocks, wrong, closedUntil } = read();
      const known = knocks.find((one) => one.ticket === hashOf(ticket));
      if (known) return standingOf(known, ticket);
      if (code === undefined) throw new Refusal(410, 'over', 'This question is over. Make a new code on your computer.');
      const open = knocks.filter(isOpen);
      if (closedUntil !== null || open.length >= mostOpen) throw badCode();
      const knock = pairing.spend(code, (_, __, madeBy): Knock => {
        const asks: Knock = { id: newId(), ticket: hashOf(ticket), name, words: twoWords(open.map(({ words }) => words)), code: nameOf(code), until: Date.now() + standsFor, madeBy, answer: null, deviceId: newId() };
        keep({ knocks: [...knocks, asks] });
        return asks;
      });
      if (knock) return standingOf(knock, ticket);
      const now = Date.now();
      keep(wrong.length + 1 >= mostWrong ? { wrong: [], closedUntil: now + closesFor } : { wrong: [...wrong, now] });
      throw badCode();
    },
    told(): Told {
      const { knocks, closedUntil } = read();
      return { open: knocks.filter(isOpen).map(({ id, name, words, until, code }) => ({ id, name, words, until, code })), closedUntil };
    },
    /** The first answer holds. */
    answer(id: string, isLetIn: boolean): void {
      const { knocks } = read();
      const knock = knocks.find((one) => one.id === id);
      const answer = isLetIn ? 'yes' : 'no';
      if (knock?.answer === answer) return;
      if (!knock || !isOpen(knock)) throw new Refusal(409, 'over', 'This question is over or was answered already. To ask anew, the other device needs a new code.');
      keep({ knocks: knocks.map((one) => (one === knock ? { ...one, answer, until: Date.now() + standsFor } : one)) });
    },
    /** With all other devices go the questions of their codes, and whoever has a yes and is not in yet. */
    endAllBut: (deviceId: string): void => dropAllBut(({ madeBy, answer }) => madeBy === deviceId && answer === null),
    endAll: (): void => dropAllBut(() => false),
  };
}

/** One answer for wrong, used and too old, and for a way that is closed. */
export const badCode = () => new Refusal(400, 'bad-code', 'This code does not work. Make a new one on your computer.');
const hashOf = (text: string) => createHash('sha256').update(text).digest('hex');
