const signs = 'abcdefghijklmnopqrstuvwxyz0123456789';
// Bytes from here on are thrown away: with them the first signs would come up more often.
const limit = 256 - (256 % signs.length);

/** An id of ours within a pattern. That of a chat, a goal or a screen may have the computer before it on which its project lies (`farId`). */
export const idSigns = '(?:[a-z0-9]{12}~)?[a-z0-9]{12}';

export function newId(): string {
  let id = '';
  while (id.length < 12) {
    for (const byte of crypto.getRandomValues(new Uint8Array(12 - id.length))) {
      if (byte < limit) id += signs[byte % signs.length];
    }
  }
  return id;
}

/** The project of the chats that belong to none (`POST /api/projects` with the kind `loose`). It is there once somebody has asked for it. */
export const looseProject = 'looseproject';
