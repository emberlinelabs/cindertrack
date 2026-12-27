import { noLine } from '../live/connection.ts';
import { sendToCore } from '../live/key.ts';
import type { FilesOf } from '../live/looks.ts';
import { askCore, wayTo } from '../panels/ask-core.ts';
import { said } from '../words/words.ts';

/** A file with the way it is to have in the project. */
export interface Coming {
  path: string;
  file: File;
}
export interface Uploads {
  count: number;
  done: number;
  /** From 0 to 1, over all of them. */
  share: number;
  isRunning: boolean;
  /** Those of whose name there is one already: nothing was written. */
  there: Coming[];
  failed: { path: string; text: string }[];
}

const atOnce = 3;

/** What was dropped, folders with everything in them. */
export async function comingIn(folder: string, data: DataTransfer): Promise<Coming[]> {
  const base = folder === '' ? '' : `${folder}/`;
  // Both have to be taken at once: after the first wait the browser has emptied it.
  const entries = [...data.items].map((item) => item.webkitGetAsEntry?.() ?? null);
  const files = [...data.files];
  if (!entries.some(Boolean)) return files.map((file) => ({ path: base + file.name, file }));
  const found: Coming[] = [];
  async function take(entry: FileSystemEntry): Promise<void> {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
      return void found.push({ path: base + entry.fullPath.slice(1), file });
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // It gives a hundred at a time, and nothing at the end.
    for (;;) {
      const some = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
      if (some.length === 0) return;
      for (const one of some) await take(one);
    }
  }
  for (const entry of entries) if (entry) await take(entry);
  return found;
}

/** What stands before the core may answer without a word of ours, such as a page that says the file is too large. */
function errorIn({ status, responseText }: XMLHttpRequest): { code: string; text: string } | undefined {
  try {
    return JSON.parse(responseText || 'null')?.error;
  } catch {
    return { code: 'failed', text: said(`CinderTrack answered with ${status}. Try again in a moment.`) };
  }
}

/** Sends files, a few at a time. `exists`: what to do where a name is taken. Gives back what stops it; what has arrived stays. */
export function upload(of: FilesOf, files: Coming[], exists: 'refuse' | 'replace' | 'both', tell: (now: Uploads) => void): () => void {
  const now: Uploads = { count: files.length, done: 0, share: 0, isRunning: true, there: [], failed: [] };
  const all = files.reduce((sum, { file }) => sum + file.size, 0) || 1;
  const sent = new Map<Coming, number>();
  const running = new Set<XMLHttpRequest>();
  const waiting = [...files];
  let isStopped = false;
  const say = () => tell({ ...now, share: [...sent.values()].reduce((sum, one) => sum + one, 0) / all });

  async function send(one: Coming): Promise<void> {
    let last: XMLHttpRequest | undefined;
    const request = await sendToCore(wayTo(of, 'files/upload', { path: one.path, exists }), one.file, (next) => {
      if (last) running.delete(last);
      running.add((last = next));
      next.upload.onprogress = ({ loaded }) => {
        sent.set(one, Math.min(loaded, one.file.size));
        say();
      };
    });
    running.delete(request);
    sent.set(one, one.file.size);
    const error = request.status === 200 ? null : (errorIn(request) ?? { code: 'away', text: said(noLine.text) });
    if (!error) now.done++;
    else if (error.code === 'exists' && exists === 'refuse') now.there.push(one);
    else if (!isStopped) now.failed.push({ path: one.path, text: error.text });
    say();
  }

  async function run(): Promise<void> {
    // Asked each time: it can be changed on the server. What is too large is not sent at all.
    const most = await askCore<{ upload: number }>(wayTo(of, 'files/limits')).then(({ upload: limit }) => limit, () => Infinity);
    const line = async () => {
      for (let one = waiting.shift(); one && !isStopped; one = waiting.shift()) {
        if (one.file.size > most) now.failed.push({ path: one.path, text: `> ${Math.floor(most / 1024 / 1024)} MB` });
        else await send(one);
      }
    };
    await Promise.all(Array.from({ length: atOnce }, line));
    now.isRunning = false;
    say();
  }
  say();
  void run();
  return () => {
    isStopped = true;
    for (const request of running) request.abort();
  };
}
