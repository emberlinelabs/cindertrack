import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { mostAttached, type Attachment } from '../../protocol/events.ts';
import { idSigns, newId } from '../../protocol/ids.ts';
import { insist, type Grounds } from '../files/grounds.ts';
import { within } from '../files/places.ts';
import { refuse } from './refuse.ts';

const ourId = new RegExp(`^${idSigns}$`);
const ourName = /^[a-z0-9]{12}(\.[a-z0-9]{1,8})?$/;

/** An id from outside becomes the name of a folder: it has to look like one of ours. */
export function checkId(id: string): void {
  if (!ourId.test(id)) refuse('bad-id', 'The id of a chat is 12 small letters and digits.');
}

/** For a chat that belongs to no project: nobody else works in it. */
export function privateFolder(root: string, chatId: string): string {
  checkId(chatId);
  const folder = path.join(root, chatId);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  return folder;
}

/** A folder that a person gives a chat beside its own, in the disk's own spelling. Ours holds the sign-ins, so of it only the private folders of chats. */
export function furtherFolder(asked: string, { home, grounds }: { home: string; grounds: Grounds }): string {
  insist(grounds, asked);
  const real = path.isAbsolute(asked) && fs.statSync(asked, { throwIfNoEntry: false })?.isDirectory() ? fs.realpathSync.native(asked) : refuse('cannot', `There is no folder ${asked}`);
  const ours = fs.realpathSync.native(home);
  const isPrivate = path.dirname(real) === path.join(ours, 'loose');
  if (!isPrivate && (within(ours, real) !== null || within(real, ours) !== null)) refuse('cannot', `${real} belongs to CinderTrack itself.`);
  return real;
}

export type Files = ReturnType<typeof filesIn>;

/** The files and pictures that go with messages: `<root>/<chat>/<a name of ours>`. What a person called one stands only in the message. */
export function filesIn(root: string) {
  function folderOf(chatId: string): string {
    return privateFolder(root, chatId);
  }

  return {
    folderOf,
    /** Also for a chat that has not begun yet. `isCopy`: it is read out of the agent's own file, perhaps again, and is then the same one. */
    keep(chatId: string, { name, mime }: Pick<Attachment, 'name' | 'mime'>, data: Uint8Array, isCopy = false): Attachment {
      if (data.byteLength > mostAttached.bytes) refuse('too-large', `${name} is larger than ${mostAttached.bytes / 1e6} MB.`);
      const ending = /\.[a-z0-9]{1,8}$/i.exec(name)?.[0].toLowerCase() ?? '';
      const id = isCopy ? createHash('sha256').update(data).digest('hex').slice(0, 12) : newId();
      const file = path.join(folderOf(chatId), `${id}${ending}`);
      fs.writeFileSync(file, data, { mode: 0o600, flag: isCopy ? 'w' : 'wx' });
      return { name, mime, path: file, bytes: data.byteLength };
    },
    /** Where a kept file lies; null when this is no name of ours. */
    find: (chatId: string, name: string): string | null => (ourId.test(chatId) && ourName.test(name) ? path.join(root, chatId, name) : null),
    /** The files of a message as they stand in this chat's folder. Those of another chat, as after a branch, are copied. */
    take(chatId: string, files: Attachment[]): Attachment[] {
      if (files.length > mostAttached.files) refuse('too-many-files', `At most ${mostAttached.files} files go with a message.`);
      return files.map((file) => {
        const [chat = '', name = '', ...more] = path.relative(root, file.path).split(path.sep);
        const isOurs = path.isAbsolute(file.path) && ourId.test(chat) && ourName.test(name) && more.length === 0;
        if (!isOurs || !fs.existsSync(file.path)) refuse('strange-file', `${file.name} is not among the files of this chat.`);
        const own = path.join(folderOf(chatId), name);
        if (!fs.existsSync(own)) fs.copyFileSync(file.path, own);
        return { ...file, path: own, bytes: fs.statSync(own).size };
      });
    },
  };
}
