import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { createPlaces, refusalOf } from '../places.ts';

export const accented = 'Bản dễ đọc.md'.normalize('NFC');

/** A project beside things that are none of its business. The real temporary folder counts as outside here. */
export function openProject(t: TestContext, files: Record<string, string> = {}) {
  const top = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'cindertrack-files-')));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  const folder = path.join(top, 'app');
  const home = path.join(top, 'home');
  const temporary = path.join(top, 'tmp');
  const others: string[] = [];
  /** Chats whose folders in our data are open here. */
  const theirs: string[] = [];
  for (const one of [folder, home, temporary]) mkdirSync(one);
  const put = (name: string, text: string | Buffer = '') => {
    mkdirSync(path.dirname(path.join(top, name)), { recursive: true });
    writeFileSync(path.join(top, name), text);
  };
  put('secret.txt', 'secret');
  for (const [name, text] of Object.entries(files)) put(`app/${name}`, text);
  const places = createPlaces({ closed: home, readable: () => [temporary, ...others], isOpen: (chatFolder) => theirs.includes(path.basename(chatFolder)) });
  return { top, folder, home, temporary, others, theirs, put, places, git: (...words: string[]) => git(folder, ...words) };
}

export const git = (folder: string, ...words: string[]) =>
  execFileSync('git', ['-C', folder, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...words], { encoding: 'utf8', stdio: 'pipe' });

/** Refused with this code, in the words the routes put it into. */
export const refused = (work: Promise<unknown>, code: string, what?: string) =>
  assert.rejects(work.catch((error) => Promise.reject(refusalOf(error, 'it'))), { code }, what);
