import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { mostPicture, type Attachment } from '../../protocol/events.ts';
import { isWithin } from '../fence.ts';
import { inline } from '../pictures.ts';
import { homeOf } from '../pi/find.ts';
import { outsideOf } from '../pi/outside.ts';
import { sessionFolders as foldersOfPi } from '../pi/session.ts';
import { hasFailed, isOfPerson, ways } from './events.ts';
import { agentFolderOf, sessionFolders } from './folders.ts';

/** Chats begun in OMP's terminal. It writes them as Pi does, with entries of its own among them. */

/** OMP keeps a larger picture in a file of its own, called by the hash of what is in it. */
function pictureOf(mime: string, data: string, file: string): Attachment | null {
  if (!data.startsWith('blob:')) return inline(mime, data);
  const hash = /^blob:sha256:([0-9a-f]{64})$/.exec(data)?.[1];
  if (!hash) return null;
  for (const folder of [path.join(path.dirname(file), '../..'), agentFolderOf(process.env)]) {
    try {
      const from = openSync(path.join(folder, 'blobs', hash), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const about = fstatSync(from);
        const bytes = about.isFile() && about.size <= mostPicture.bytes ? readFileSync(from) : null;
        if (bytes && createHash('sha256').update(bytes).digest('hex') === hash) return inline(mime, bytes.toString('base64'));
      } finally {
        closeSync(from);
      }
    } catch {
      // Not in this one. OMP clears away what it no longer needs; the words stay.
    }
  }
  return null;
}

export const outside = outsideOf({
  ways,
  foldersOf: sessionFolders,
  isIts(file, first, head, environment) {
    // Those of its helpers lie beside or below a chat and are not called after their own id.
    if (!file.endsWith(`_${head.id}.jsonl`)) return false;
    // Only OMP writes a title above a chat. Older ones did not, and are its own where Pi does not keep its chats too.
    return first.type === 'title' || !foldersOfPi(homeOf(environment), environment).some((folder) => isWithin(folder, file));
  },
  nameOf: async (_, first) => (typeof first.title === 'string' ? first.title.trim() : undefined),
  asPi(value) {
    if (value.type === 'custom_message' && value.customType === 'skill-prompt' && value.attribution === 'user') {
      const { prompt, name, args } = value.details ?? {};
      return { ...value, type: 'message', message: { role: 'user', content: String(prompt ?? `/skill:${name} ${args ?? ''}`).trim() } };
    }
    if (value.type !== 'message') return value;
    const { message } = value;
    if (message?.role === 'user' && !isOfPerson(message)) return { ...value, type: 'custom' };
    return message?.role === 'toolResult' ? { ...value, message: { ...message, isError: hasFailed(message.toolName, message.isError, message.details) } } : value;
  },
  pictureOf,
});
