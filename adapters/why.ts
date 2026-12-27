/** What Node says of a file, a program or an address, in words of ours: `connect ECONNREFUSED 127.0.0.1:80` helps nobody. By its code. */
const meanings: Record<string, string> = {
  ENOENT: 'It is not there.',
  EACCES: 'Your account may not do that on this computer.',
  EPERM: 'Your account may not do that on this computer.',
  ENOSPC: 'The disk of this computer is full.',
  ECONNREFUSED: 'Nothing answers at this address.',
  ENOTFOUND: 'This address cannot be found. Is this computer online?',
  EAI_AGAIN: 'This address cannot be found. Is this computer online?',
  ENETUNREACH: 'This address cannot be found. Is this computer online?',
  ETIMEDOUT: 'It did not answer in time. Try again.',
  UND_ERR_CONNECT_TIMEOUT: 'It did not answer in time. Try again.',
  ECONNRESET: 'The connection broke off. Try again.',
  EPIPE: 'The connection broke off. Try again.',
  UND_ERR_SOCKET: 'The connection broke off. Try again.',
};

/** A key that its provider has ended: signing in brings no new one, so whoever reads this needs the agent's words and not that advice. */
export const isKeyOver = (text: string): boolean => /\bapi[ _-]?key\b[^.\n]*\b(?:expired|revoked|disabled|deactivated)\b|signing in again will not/i.test(text);

/** For whoever reads it. What is no trouble of Node's own keeps its words. */
export function whyOf(error: unknown): string {
  const { code, cause, name, message } = error as NodeJS.ErrnoException & { cause?: NodeJS.ErrnoException };
  if (name === 'TimeoutError' || name === 'AbortError') return meanings.ETIMEDOUT!;
  // Of several addresses that were tried, the first says why.
  const deeper = [code, cause?.code, (cause as AggregateError | undefined)?.errors?.[0]?.code].find((one) => typeof one === 'string' && one in meanings);
  return deeper ? meanings[deeper]! : message || String(code ?? error);
}
