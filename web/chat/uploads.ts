import { placeNow } from '../frame/place.ts';
import { useSyncExternalStore } from 'react';

import { AttachmentSchema, mostAttached, type Attachment } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import { draftOf, writeDraft } from './draft.ts';
import { reasonIn } from '../live/ask.ts';
import { noLine, Refused } from '../live/connection.ts';
import { sendToCore, toCore } from '../live/key.ts';
import { isUnderThumb } from '../frame/width.ts';
import { keptAt } from './links.ts';
import { smaller } from './smaller.ts';

/** A file on its way to the core, or one that did not get there. */
export interface Upload {
  id: string;
  file: File;
  /** `left` and `large` were never sent. */
  state: 'going' | 'failed' | 'large' | 'left';
  /** How much of it has gone out, 0 to 1. */
  share?: number;
  /** Where in the text it was pasted, when it is a long text. */
  pastedAt?: number;
  /** The picture as it was, where `file` is a smaller one made of it. */
  whole?: File;
}

const none: Upload[] = [];
const uploads = new Map<string, Upload[]>();
const pasted = new Map<string, number>();
// shortcut: only as long as this page is open; keep them in the browser's store if somebody misses one after a reload.
const wholes = new Map<string, File>();
/** What is on its way, by the name of the upload. */
const running = new Map<string, XMLHttpRequest>();
const listeners = new Set<() => void>();

function keep(name: string, next: Upload[]): void {
  uploads.set(name, next);
  for (const listener of listeners) listener();
}
const of = (name: string) => uploads.get(name) ?? none;

/** `chatId` also of a chat that has not begun: its files wait for it. A picture that is too large is made smaller first (`wholeOf`), all else goes as it is. */
export function addFiles(name: string, chatId: string, files: File[], pastedAt?: number): void {
  let room = mostAttached.files - draftOf(name).files.length - of(name).filter(({ state }) => state === 'going' || state === 'failed').length;
  const mayShrink = (file: File) => file.type.startsWith('image/');
  const added = files.map((file): Upload => {
    const state = file.size > mostAttached.bytes && !mayShrink(file) ? 'large' : room-- > 0 ? 'going' : 'left';
    return { id: newId(), file, state, ...(pastedAt !== undefined && { pastedAt }) };
  });
  keep(name, [...of(name), ...added]);
  void (async () => {
    // One after the other: a phone has no memory for ten large pictures at once.
    for (const upload of added) {
      if (upload.state !== 'going') continue;
      const file = mayShrink(upload.file) ? await smaller(upload.file, isUnderThumb()) : upload.file;
      const next: Upload = { ...upload, file, ...(file !== upload.file && upload.file.size <= mostAttached.bytes && { whole: upload.file }), state: file.size > mostAttached.bytes ? 'large' : 'going' };
      if (!change(next)) continue;
      if (next.state === 'going') void send(chatId, next);
    }
  })();
}
/** In which box it stands by now; undefined: it was taken away meanwhile. */
const boxOf = (id: string): string | undefined => [...uploads].find(([, all]) => all.some((one) => one.id === id))?.[0];
/** The words have gone to another box, and take along what is still on its way. */
export function moveUploads(from: string, to: string): void {
  if (of(from).length === 0) return;
  keep(to, [...of(to), ...of(from)]);
  keep(from, none);
}
/** False: it was taken away meanwhile. */
function change(next: Upload): boolean {
  const name = boxOf(next.id);
  if (name === undefined) return false;
  keep(name, of(name).map((one) => (one.id === next.id ? next : one)));
  return true;
}

export function sendAgain(chatId: string, upload: Upload): void {
  const again: Upload = { ...upload, state: 'going', share: 0 };
  if (change(again)) void send(chatId, again);
}
export function dropUpload(name: string, id: string): void {
  keep(name, of(name).filter((one) => one.id !== id));
  // The rest of it would hold up everything else on a slow line.
  running.get(id)?.abort();
  running.delete(id);
}

/** The box is gone, and what is still on its way to it. */
export const dropUploads = (name: string): void => { for (const { id } of of(name)) dropUpload(name, id); };

async function handOver(chatId: string, file: File, begun: (request: XMLHttpRequest) => void = () => {}): Promise<Attachment> {
  const request = await sendToCore(`/api/chats/${chatId}/files?${new URLSearchParams({ name: file.name, mime: file.type })}`, file, begun);
  if (request.status === 0) throw new Refused(noLine);
  const answer = new Response(request.responseText, { status: request.status });
  if (!answer.ok) throw new Refused(await reasonIn(answer));
  return AttachmentSchema.parse(await answer.json());
}
/** Puts another file in the place of one that goes with the message. */
export async function replaceFile(name: string, chatId: string, path: string, file: File): Promise<Attachment> {
  const kept = await handOver(chatId, file);
  writeDraft(name, (now) => ({ ...now, files: now.files.some((one) => one.path === path) ? now.files.map((one) => (one.path === path ? kept : one)) : [...now.files, kept] }));
  return kept;
}

async function send(chatId: string, upload: Upload): Promise<void> {
  const { id, file, pastedAt } = upload;
  try {
    const kept = await handOver(chatId, file, (request) => {
      running.set(id, request);
      request.upload.onprogress = ({ loaded, total }) => void change({ ...upload, share: loaded / total });
    });
    running.delete(id);
    // Taken away while it was on its way.
    const name = boxOf(id);
    if (name === undefined) return;
    if (pastedAt !== undefined) pasted.set(kept.path, pastedAt);
    if (upload.whole) wholes.set(kept.path, upload.whole);
    dropUpload(name, id);
    writeDraft(name, (now) => ({ ...now, files: [...now.files, kept] }));
  } catch {
    change({ ...upload, state: 'failed' });
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const useUploads = (name: string): Upload[] => useSyncExternalStore(subscribe, () => of(name));

/** It never can go along. The message waits all the same, until somebody has seen that and left it out. */
export const isTooMuch = ({ state }: Upload): boolean => state === 'large' || state === 'left';
export const leaveOut = (name: string): void => keep(name, of(name).filter((one) => !isTooMuch(one)));

export const isPicture = ({ mime }: Pick<Attachment, 'mime'>): boolean => mime.startsWith('image/');
/** What the page stands at, when nobody says: a path does not tell which computer it is on. */
function onScreen(): string {
  const place = placeNow();
  return 'chatId' in place ? place.chatId : 'goalId' in place ? place.goalId : '';
}
export const addressOfFile = (path: string, beside = onScreen()): string => keptAt(path, beside);

export const pastedAt = (path: string): number | undefined => pasted.get(path);
/** The picture as it was chosen, where a smaller one goes in its place. */
export const wholeOf = (path: string): File | undefined => wholes.get(path);
/** A long paste becomes text again, where it was pasted. */
export async function putBack(name: string, { path }: Attachment, chatId: string): Promise<void> {
  const answer = await toCore(addressOfFile(path, chatId));
  if (!answer.ok) throw new Refused(await reasonIn(answer));
  const words = await answer.text();
  writeDraft(name, (now) => {
    const at = Math.min(pasted.get(path) ?? now.text.length, now.text.length);
    return { ...now, text: now.text.slice(0, at) + words + now.text.slice(at), files: now.files.filter((one) => one.path !== path) };
  });
}
