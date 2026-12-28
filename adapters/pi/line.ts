import { trouble } from './link.ts';

type Work = (stillWanted: () => void) => Promise<{ until: Promise<void> } | void>;

interface Ports {
  isClosed(): boolean;
  isInTurn(): boolean;
  /** What has to be over as well before the next one begins. */
  aborting(): Promise<unknown>;
}

/** One thing after another: turns, and folding. */
export function createLine(label: string, { isClosed, isInTurn, aborting }: Ports) {
  let line: Promise<void> = Promise.resolve();
  /** Work that waits or is on its way to the agent. A turn that runs is not among it any more. */
  let pending = 0;
  /** Tells who was already waiting when a person said stop. */
  let stops = 0;
  /** Messages that wait for their turn, or were stopped before it. The same message may come again, so each sending is marked by itself. */
  const held = new Map<string, { isBack: boolean }>();

  /** Runs `work` when everything before it is over. The line goes on once `until` is done as well, which the caller does not wait for. */
  const inLine = async (work: Work): Promise<void> => {
    const before = line;
    const mine = Promise.withResolvers<void>();
    line = mine.promise;
    pending++;
    const known = stops;
    const stillWanted = () => {
      if (isClosed()) throw trouble('closed', 'The chat is closed, nothing was sent');
      if (stops !== known) throw trouble('stopped', `Stopped before ${label} had it, nothing was sent`);
    };
    let until: Promise<void> | undefined;
    try {
      await before;
      stillWanted();
      until = (await work(stillWanted))?.until;
    } finally {
      pending--;
      void Promise.resolve(until).then(aborting).then(() => mine.resolve());
    }
  };

  return {
    /**
     * Work that has to wait is ours from now on, and the caller goes on: whoever hands out the commands one by one could not steer or stop
     * otherwise. What goes wrong later is told by `late`; what a person stopped, closed or took back is no fault.
     */
    async hand(work: Work, late: (error: Error & { code?: string }) => void): Promise<void> {
      const mustWait = pending > 0 || isInTurn();
      const done = inLine(work);
      if (!mustWait) return done;
      void done.catch((error) => { if (!['stopped', 'closed', 'taken-back'].includes(error.code)) late(error); });
    },
    /** Notes a message that waits. What comes back is called when its turn has come, and throws if it was taken back meanwhile. */
    hold(messageId: string): () => void {
      const sending = { isBack: false };
      held.set(messageId, sending);
      return () => {
        if (held.get(messageId) === sending) held.delete(messageId);
        if (sending.isBack) throw trouble('taken-back', 'The message was taken back, nothing was sent');
      };
    },
    /** Taken back while it waits, or stopped before its turn: the agent never had it. False: it is not among those. */
    takeBack(messageId: string): boolean {
      const waits = held.get(messageId);
      if (waits) waits.isBack = true;
      return held.delete(messageId);
    },
    /** Whoever waits now is not begun any more. */
    stop() { stops++; },
    /** Resolves when all that is in it now is over. */
    over: () => line,
  };
}
