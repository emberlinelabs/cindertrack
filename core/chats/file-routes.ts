import { createReadStream, existsSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

import type { Attachment } from '../../protocol/events.ts';
import { MentionWishSchema } from '../../protocol/services.ts';
import type { Core } from '../core.ts';
import { findIssue, issueText } from '../git/requests.ts';
import { Refused } from '../goals/states.ts';
import { check, type Asked, type Route } from '../http.ts';
import { piecesOf } from '../pieces.ts';
import { Refusal } from '../refusal.ts';
import { mostAttached } from '../../protocol/events.ts';
import { keepOutline, outlineOf, outlineOfGoal } from './mention.ts';

const FileSchema = z.object({ name: z.string().trim().min(1).max(300), mime: z.string().max(200).default('') });

/** Pictures a browser may draw. Everything else is only saved: a page of a stranger must not run under our address. */
const drawn: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.svg': 'image/svg+xml',
};

/** The files that go with messages, also of a chat that has not begun: they are there before it is sent. */
export function chatFileRoutes({ files, store, goal, bring }: Pick<Core, 'files' | 'store' | 'goal'> & Partial<Pick<Core, 'bring'>>): Route[] {
  const projectOf = (id: string) => store.shown.projects(store.projects.list()).find((project) => project.id === id) ?? notFound('There is no such project.');
  return [
    {
      method: 'POST',
      path: '/api/chats/:id/mention',
      for: 'device',
      async run({ params, body }) {
        const wish = check(MentionWishSchema, body);
        if ('issue' in wish) {
          const { path: folder } = projectOf(wish.projectId);
          const found = await findIssue(folder, String(wish.issue));
          if (found.state !== 'issue') throw new Refusal(404, 'not-found', `Issue #${wish.issue} could not be read at GitHub.`);
          return orRefuse(() => keepOutline(files, params.id!, `#${wish.issue} ${found.issue.title}`, issueText(found.issue)));
        }
        const [chat] = 'chatId' in wish ? store.chats.lines([wish.chatId]) : [];
        const about = 'goalId' in wish ? await goal(wish.goalId) : null;
        if (!chat && !about) throw new Refusal(404, 'not-found', 'There is no such chat or goal.');
        if (chat) await bring?.(chat.id);
        const [title, text] = chat ? [chat.title, outlineOf(store, chat)] : [about!.title, outlineOfGoal(about!)];
        return orRefuse(() => keepOutline(files, params.id!, title, text));
      },
    },
    {
      method: 'POST',
      path: '/api/chats/:id/files',
      for: 'device',
      takes: 'stream',
      async run({ params, query, headers, sent }) {
        const { name, mime } = check(FileSchema, Object.fromEntries(query));
        const data = await bytesOf(name, headers, sent);
        return orRefuse(() => files.keep(params.id!, { name, mime: mime || 'application/octet-stream' }, data));
      },
    },
    {
      method: 'GET',
      path: '/api/chats/:id/files/:name',
      for: 'device',
      ticket: true,
      run({ params }) {
        const file = files.find(params.id!, params.name!);
        if (!file || !existsSync(file)) throw new Refusal(404, 'not-found', 'This file is not here any more.');
        const type = drawn[path.extname(file)];
        return {
          headers: {
            'content-type': type ?? 'application/octet-stream',
            ...(!type && { 'content-disposition': 'attachment' }),
            // A drawing (SVG) may hold a script: opened by itself it can do nothing.
            'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
            // Its name is ours and never given twice.
            'cache-control': 'private, max-age=31536000, immutable',
          },
          body: createReadStream(file),
        };
      },
    },
  ];
}

const notFound = (text: string): never => {
  throw new Refusal(404, 'not-found', text);
};
function orRefuse(keep: () => Attachment): { body: Attachment } {
  try {
    return { body: keep() };
  } catch (error) {
    throw error instanceof Refused ? new Refusal(400, error.code, error.message) : error;
  }
}

async function bytesOf(name: string, headers: Asked['headers'], sent: Asked['sent']): Promise<Buffer> {
  const tooLarge = new Refusal(413, 'too-large', `${name} is larger than ${mostAttached.bytes / 1e6} MB.`);
  // Said before reading: to stop in the middle ends the connection, and nobody hears why.
  if (Number(headers['content-length']) > mostAttached.bytes) throw tooLarge;
  const pieces: Buffer[] = [];
  let bytes = 0;
  for await (const piece of piecesOf(sent)) {
    bytes += piece.length;
    if (bytes > mostAttached.bytes) throw tooLarge;
    pieces.push(piece);
  }
  return Buffer.concat(pieces);
}
