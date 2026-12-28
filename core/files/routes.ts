import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { check, type Answered, type Asked, type Route } from '../http.ts';
import { Refusal } from '../refusal.ts';
import { createBin } from './bin.ts';
import { bestOf, createNames, pointAt } from './find.ts';
import { detailsOf, listFolder } from './list.ts';
import { packedIn } from './packed.ts';
import { isOwnFolder, refusalOf, within, type Place, type Places, type Room } from './places.ts';
import { attachment, largestWhole, openFile, sendFile } from './read.ts';
import type { Rooms } from './rooms.ts';
import { findText } from './search.ts';
import { createWriter } from './write.ts';
import { zipOf } from './zip.ts';

const whole = z.coerce.number().int().nonnegative();
const PathSchema = z.object({ path: z.string() });
const FolderSchema = PathSchema.extend({ from: whole.default(0), most: whole.min(1).max(5000).default(2000) });
const NamesSchema = z.object({ find: z.string().max(200) });
const TextsSchema = z.object({ find: z.string().min(2).max(200).regex(/^[^\r\n\0]*$/, 'one line only') });
const PointSchema = z.object({ text: z.string().min(1).max(4096) });
const OpenSchema = PathSchema.extend({ line: whole.min(1).default(1), at: whole.optional() });
const OpenInSchema = PathSchema.extend({ line: whole.min(1).default(1), show: z.boolean().default(false), program: z.string().regex(/^[a-z]+$/).optional() });
/** `version`: how the page knows this file. It asks at another address when there is another, so this answer is kept. */
const BytesSchema = PathSchema.extend({ download: z.string().optional(), version: z.string().optional() });
const ExistsSchema = z.enum(['refuse', 'replace', 'both']).default('refuse');
const UploadSchema = PathSchema.extend({ exists: ExistsSchema });
const SaveSchema = PathSchema.extend({
  text: z.string(),
  encoding: z.enum(['utf-8', 'utf-8-bom', 'utf-16le', 'utf-16be']),
  /** Of the version that was read; null for a new file. */
  hash: z.string().nullable(),
});
const MoveSchema = z.object({ from: z.string(), to: z.string(), exists: ExistsSchema });
const RestoreSchema = z.object({ id: z.string(), exists: z.enum(['refuse', 'both']).default('refuse') });

/** `home`: our own data, which holds our bin. */
export function filesRoutes({ rooms, home, systemBin, openIn, mostUpload = 200 * 1024 * 1024 }: {
  rooms: Rooms;
  home: string;
  systemBin?: (real: string) => Promise<boolean>;
  /** Opens a file in the program the person chose, on this computer. */
  openIn?: (real: string, line: number, isShown: boolean, program?: string) => Promise<void>;
  /** Bytes of one file that comes from a page. */
  mostUpload?: number;
}): Route[] {
  const names = createNames();
  const writer = createWriter(rooms.places);
  const bin = createBin({ places: rooms.places, writer, folder: path.join(home, 'bin'), system: systemBin });
  bin.clear().catch((error) => console.error('The bin could not be cleared:', error));

  function route<T extends z.ZodType>(method: 'GET' | 'POST', name: string, schema: T, run: (room: Room, given: z.infer<T>, asked: Asked, places: Places) => Promise<Answered>, { takes, ticket }: Pick<Route, 'takes' | 'ticket'> = {}): Route {
    return {
      method,
      path: `/api/projects/:id/files/${name}`,
      for: 'device',
      takes,
      ticket,
      async run(asked) {
        const given = check(schema, method === 'GET' || takes === 'stream' ? Object.fromEntries(asked.query) : asked.body);
        const { path: named, from } = given as { path?: string; from?: unknown };
        try {
          return await run(await rooms.of(asked.params.id!, asked.query.get('chat')), given, asked, rooms.placesOf(asked.params.id!));
        } catch (error) {
          throw refusalOf(error, named || (typeof from === 'string' ? from : 'This'));
        }
      },
    };
  }

  const placed = ({ path: name }: Place): Answered => ({ body: { path: name } });

  return [
    route('GET', 'folder', FolderSchema, async (room, { path: asked, from, most }, _, places) => ({ body: await listFolder(places, await places.at(room, asked), { from, most }) })),
    route('GET', 'details', PathSchema, async (room, { path: asked }, _, places) => ({ body: await detailsOf(places, room, asked) })),
    route('GET', 'point', PointSchema, async (room, { text }, _, places) => ({ body: await pointAt(places, room, text) })),
    route('GET', 'names', NamesSchema, async (room, { find }) => {
      const { index, complete } = await names.of(room);
      return { body: { hits: bestOf(index, find), complete } };
    }),
    route('GET', 'texts', TextsSchema, async (room, { find }, { gone }) => {
      const lines = async function* () {
        const data = await realpath(home).catch(() => home);
        const isOwn = isOwnFolder(data, room);
        for await (const line of findText(room, find, gone)) {
          // The programs that look do not go through `places`, and a home folder as a project holds our data too.
          if ('path' in line && !isOwn && within(data, path.join(room, line.path)) !== null) continue;
          yield `${JSON.stringify(line)}\n`;
        }
      };
      return { headers: { 'content-type': 'application/x-ndjson' }, body: Readable.from(lines()) };
    }),
    route('GET', 'open', OpenSchema, async (room, { path: asked, line, at }, _, places) => ({ body: await openFile(places, await places.at(room, asked), { line, at }) })),
    route('POST', 'open-in', OpenInSchema, async (room, { path: asked, line, show, program }, { address }, places) => {
      // A window that opens on a computer far away helps nobody.
      if (!openIn || !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):/.test(address)) throw new Refusal(409, 'not-here', 'A program is opened only from a page on the computer itself.');
      const { real } = await places.at(room, asked);
      await openIn(real, line, show, program);
      return {};
    }),
    route('GET', 'bytes', BytesSchema, async (room, { path: asked, download, version }, { headers }, places) => {
      const answer = await sendFile(places, await places.at(room, asked), headers, download !== undefined);
      return version === undefined ? answer : { ...answer, headers: { ...answer.headers, 'cache-control': 'private, max-age=31536000, immutable' } };
    }, { ticket: true }),
    route('GET', 'archive', PathSchema, async (room, { path: asked }, _, places) => {
      const { name, stream } = await zipOf(places, await places.at(room, asked));
      return { headers: { 'content-type': 'application/zip', 'content-disposition': attachment(name) }, body: stream };
    }, { ticket: true }),
    route('GET', 'packed', PathSchema, async (room, { path: asked }, _, places) => ({ body: await packedIn(places, await places.at(room, asked)) })),
    route('GET', 'limits', z.object({}), async () => ({ body: { upload: mostUpload, text: largestWhole } })),
    route('GET', 'bin', z.object({}), async (room) => ({ body: await bin.list(room) })),
    // As JSON a letter takes up to six bytes for one.
    route('POST', 'save', SaveSchema, async (room, { path: asked, ...text }) => ({ body: { version: await writer.save(room, asked, text) } }), { takes: 6 * largestWhole + 64 * 1024 }),
    route('POST', 'new-folder', PathSchema, async (room, { path: asked }) => placed(await writer.makeFolder(room, asked))),
    route('POST', 'move', MoveSchema, async (room, { from, to, exists }) => placed(await writer.move(room, from, to, exists))),
    route('POST', 'copy', MoveSchema, async (room, { from, to, exists }) => placed(await writer.copy(room, from, to, exists))),
    route('POST', 'delete', PathSchema, async (room, { path: asked }) => ({ body: await bin.put(room, asked) })),
    route('POST', 'restore', RestoreSchema, async (room, { id, exists }) => placed(await bin.restore(room, id, exists))),
    route('POST', 'upload', UploadSchema, async (room, { path: asked, exists }, { sent, headers }) => {
      const most = mostUpload;
      if (Number(headers['content-length']) > most) throw new Refusal(413, 'too-large', `${asked} is over ${most / 1024 / 1024} MB.`, { most });
      return placed(await writer.upload(room, asked, sent, { exists, most }));
    }, { takes: 'stream' }),
  ];
}
