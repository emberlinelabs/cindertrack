import { mkdirSync, openSync, closeSync, readSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

import type { Attachment } from '../../protocol/events.ts';
import { kindOf } from '../pictures.ts';
import type { PictureSource } from './items.ts';

/** Keeps pictures that come as bytes where Codex keeps its own. Null: there is no picture. */
export function pictureKeeper(environment: NodeJS.ProcessEnv, thread: string): (from: PictureSource) => Attachment | null {
  const home = environment.CODEX_HOME || path.join(environment.HOME || homedir(), '.codex');
  return (from) => {
    try {
      let file = 'path' in from ? from.path : '';
      let head = Buffer.alloc(12);
      if ('base64' in from) {
        const bytes = Buffer.from(from.base64, 'base64');
        head = bytes.subarray(0, 12);
        const kind = kindOf(head);
        if (!kind) return null;
        const folder = path.join(home, 'generated_images', thread);
        mkdirSync(folder, { recursive: true });
        file = path.join(folder, `${from.id.replace(/[^\w-]/g, '_')}.${kind.ending}`);
        writeFileSync(file, bytes);
      } else {
        const opened = openSync(file, 'r');
        try {
          readSync(opened, head);
        } finally {
          closeSync(opened);
        }
      }
      const kind = kindOf(head);
      return kind && { name: path.basename(file), mime: kind.mime, path: file, bytes: statSync(file).size };
    } catch {
      return null;
    }
  };
}
