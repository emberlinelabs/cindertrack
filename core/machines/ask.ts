import { request, type Agent, type IncomingMessage, type OutgoingHttpHeaders } from 'node:http';
import type { Readable } from 'node:stream';

/** A core that is reached over a socket of this computer: another machine's behind its tunnel, or that of a person who was invited. */
export interface Way {
  socketPath: string;
  agent: Agent;
}

/** Asks that core one thing. Rejects with `away` when nobody answers there. */
export function askOver({ socketPath, agent }: Way, asked: { method: string; path: string; headers: OutgoingHttpHeaders; body?: Readable | Buffer; signal?: AbortSignal; timeout?: number }, away: () => Error): Promise<IncomingMessage> {
  const { body, ...how } = asked;
  return new Promise((resolve, reject) => {
    const sent = request({ socketPath, agent, ...how }, resolve);
    sent.on('timeout', () => sent.destroy());
    sent.on('error', () => reject(away()));
    if (!body || Buffer.isBuffer(body)) return void sent.end(body);
    body.on('error', () => sent.destroy());
    body.pipe(sent);
  });
}
