import { lastWords, startRpc, trouble, type Link, type LinkStart } from '../pi/link.ts';
import type { JsonRecord } from '../pi/wire.ts';
import { about } from './about.ts';
import { joined } from './chunks.ts';

const beginLimit = 30_000;
/** With this it says that it takes commands. */
const hello = 'ready';

export interface OmpLink extends Link {
  /** Resolves once it takes commands. Rejects with its own reason when it ends before that. */
  begun: Promise<void>;
  /** Why it ended, as far as it said so. */
  lastWords(): string;
}

/** One running `omp --mode rpc`. */
export function startOmp({ hear, ...start }: LinkStart): OmpLink {
  const ready = Promise.withResolvers<JsonRecord>();
  /** OMP tells a failure on its protocol and not always beside it. */
  let failure = '';
  const link = startRpc(about.label, {
    ...start,
    hear(record) {
      if (record.type === hello) return ready.resolve(record);
      if (record.type === 'notice' && record.level === 'error') failure = String(record.message);
      hear?.(record);
    },
    // Its processes share one that keeps the sessions of all: ended with this one, it would take the person's other windows along. What OMP runs itself it ends when it is let go in peace.
  }, { through: joined, isKilledAlone: true });
  const why = () => lastWords(failure || link.printed());
  const timer = setTimeout(() => ready.reject(trouble('no-answer', `${about.label} did not answer "${hello}" within ${beginLimit / 1000} s`)), beginLimit);
  void link.gone.then(() => {
    const [said = ''] = link.printed().trim().split('\n');
    ready.reject(/No default model selected/.test(said) ? trouble('signed-out', `${about.label} is not signed in. Run \`${about.signIn}\`. It says: ${said}`) : trouble('ended', `${about.label} ended${why()}`));
  });
  const begun = (async () => {
    const { supportedProtocolVersions } = await ready.promise.finally(() => clearTimeout(timer));
    // In the first one a frame that is too long is cut.
    if (Array.isArray(supportedProtocolVersions) && supportedProtocolVersions.includes(2)) await link.ask({ type: 'negotiate_protocol', protocolVersion: 2 }, beginLimit);
  })();
  // Whoever waits for it hears it.
  begun.catch(() => {});
  return { ...link, begun, lastWords: why };
}
