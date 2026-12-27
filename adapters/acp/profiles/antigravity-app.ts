import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import type { OutsideChat } from '../../contract.ts';
import type { Profile } from '../profile.ts';

const folderOf = (environment: NodeJS.ProcessEnv) => path.join(environment.HOME ?? os.homedir(), '.gemini/antigravity');

/** The first folder of a chat. Null: it has none on this computer. */
function firstFolder(uris: unknown): string | null {
  try {
    return fileURLToPath(JSON.parse(String(uris))[0]);
  } catch {
    return null;
  }
}

/** The chats of Antigravity's desktop app. `agy` opens a chat only from the store it was started on, and by itself that is the one of the command line. */
export const antigravityApp: NonNullable<Profile['otherStore']> = {
  // The only spelling that `agy acp` and `agy` itself both take.
  words: ['--app_data_dir', 'antigravity'],
  // The folder is made with the chat, before anything is said in it.
  holds: (session, environment) => /^[\w-]+$/.test(session) && existsSync(path.join(folderOf(environment), 'brain', session)),
  chats(since, environment) {
    const file = path.join(folderOf(environment), 'conversation_summaries.db');
    if (!existsSync(file)) return [];
    const db = new DatabaseSync(file, { readOnly: true, timeout: 2_000 });
    try {
      // The app copies the chats of the command line into its list, and helpers stand there too.
      const rows = db.prepare(`SELECT conversation_id AS id, title, workspace_uris AS uris, last_modified_time AS time FROM conversation_summaries WHERE app_data_dir = 'antigravity' AND parent_conversation_id = ''`).all();
      return rows.flatMap(({ id, title, uris, time }): OutsideChat[] => {
        const folder = firstFolder(uris);
        const changedAt = Date.parse(String(time)) || 0;
        if (!folder || changedAt < since) return [];
        const name = String(title) || null;
        return [{ agentSession: String(id), folder, title: name, named: name !== null, file: '', size: 0, createdAt: changedAt, changedAt }];
      });
    } finally {
      db.close();
    }
  },
};
