import net from 'node:net';

/** Errors that say it for sure: no way out of this computer, or nobody knows the name. Silence may be a slow network, and a refusal comes from the other end. */
const noWay = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'ENETDOWN', 'EHOSTUNREACH']);

/** Whether this computer surely has no way to this address now. */
export function isOutOfReach(address: URL): Promise<boolean> {
  const { hostname, protocol, port } = address;
  return new Promise((resolve) => {
    const line = net.connect({ host: hostname, port: Number(port) || (protocol === 'http:' ? 80 : 443), timeout: 3_000 });
    const over = (is: boolean) => { line.destroy(); resolve(is); };
    line.once('connect', () => over(false)).once('timeout', () => over(false)).once('error', (error: NodeJS.ErrnoException) => over(noWay.has(error.code ?? '')));
  });
}
