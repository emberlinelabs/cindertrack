import type { Outgoing } from '../../protocol/commands.ts';
import { pictureOf } from '../pictures.ts';
import { trouble } from './link.ts';

/** A message as Pi takes it: pictures go along where the model sees them, all other files are named. */
export function bodyOf({ text, files }: Outgoing, seesPictures: boolean): { message: string; images?: object[] } {
  const all = files.map((file) => ({ file, picture: seesPictures ? pictureOf(file) : null }));
  const shown = all.flatMap(({ picture }) => (picture ? [picture] : []));
  const named = all.filter(({ picture }) => !picture).map(({ file }) => file);
  const message = named.length ? `${text}\n\nFiles that go with this message:\n${named.map((file) => file.path).join('\n')}`.trim() : text;
  // Pi would start a turn for nothing at all.
  if (!message.trim() && !shown.length) throw trouble('empty', 'The message is empty, nothing was sent');
  return { message, ...(shown.length && { images: shown.map(({ mime, bytes }) => ({ type: 'image', data: bytes.toString('base64'), mimeType: mime })) }) };
}
