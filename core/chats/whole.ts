import { open, stat } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

import { idSigns } from '../../protocol/ids.ts';
import type { WholePiece } from '../../protocol/talk.ts';
import { check, type Route } from '../http.ts';
import { Refusal } from '../refusal.ts';
import type { Store } from '../store/open.ts';
import type { Files } from './files.ts';

const pieceBytes = 256 * 1024;
const ourFile = new RegExp(`^${idSigns}/whole/[0-9a-f]{32}\\.txt$`);
const FromSchema = z.object({ from: z.coerce.number().int().nonnegative().default(0) });

/** The whole of an output that stands in its row with a piece cut out, piece after piece. */
export function wholeRoutes({ store, files }: { store: Pick<Store, 'chats' | 'rowsOf'>; files: Files }): Route[] {
  return [
    {
      method: 'GET',
      path: '/api/chats/:id/whole/:item',
      for: 'device',
      async run({ params, query }) {
        const { from } = check(FromSchema, Object.fromEntries(query));
        const gone = new Refusal(404, 'not-found', 'The whole of this output is not here any more.');
        const chatId = params.id!;
        const [row] = store.chats.get(chatId) ? store.rowsOf(chatId, [params.item!]) : [];
        const file = row?.kind === 'act' ? row.body.output?.whole?.path : undefined;
        // The path comes from a row, which an adapter wrote. Only what lies among our own files is read; after a branch in another chat's folder.
        const inside = file && path.relative(path.dirname(files.folderOf(chatId)), file).split(path.sep);
        if (!file || !inside || !ourFile.test(inside.join('/'))) throw gone;
        const bytes = await stat(file).then(({ size }) => size, () => null);
        if (bytes === null) throw gone;
        const handle = await open(file);
        try {
          const { buffer, bytesRead } = await handle.read(Buffer.alloc(pieceBytes + 1), 0, pieceBytes + 1, from);
          // One more is read: it tells whether a letter goes on.
          let to = Math.min(bytesRead, pieceBytes);
          // Not in the middle of a letter, and at the end of a line where there is one.
          if (from + to < bytes) {
            const line = buffer.lastIndexOf(10, to - 1);
            if (line > 0) to = line + 1;
            else while (to > 0 && (buffer[to]! & 0xc0) === 0x80) to--;
          }
          return { body: { text: buffer.toString('utf8', 0, to), next: from + to < bytes ? from + to : null } satisfies WholePiece };
        } finally {
          await handle.close();
        }
      },
    },
  ];
}
