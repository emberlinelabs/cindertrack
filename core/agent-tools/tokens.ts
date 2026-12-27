import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import type { Store } from '../store/open.ts';

const hashOf = (token: string) => createHash('sha256').update(token).digest('base64url');

/** One right to call the tools for each chat. Only its runner knows it; here lies what it can be recognised by, so it outlives a restart of the core. */
export function tokensOn(rows: Store['settings']) {
  return {
    /** For a new run of the chat. The right of the run before ends with it. */
    give(chatId: string): string {
      const token = `${chatId}.${randomBytes(32).toString('base64url')}`;
      rows.set(chatId, 'toolsToken', hashOf(token));
      return token;
    },
    chatOf(token: string): string | null {
      const chatId = token.slice(0, Math.max(token.lastIndexOf('.'), 0));
      const known = rows.get(chatId, 'toolsToken');
      return typeof known === 'string' && timingSafeEqual(Buffer.from(known), Buffer.from(hashOf(token))) ? chatId : null;
    },
  };
}
