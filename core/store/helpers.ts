import type { HelperLine } from '../../protocol/wire.ts';
import type { Item, ItemOf } from '../../protocol/items.ts';
import { toItem } from './items.ts';
import type { Base } from './open.ts';
import { tableOf } from './table.ts';

/** The folder that was made for a helper. */
export interface Made {
  /** Its branch is `goal/<name>` and the folder ends in it: so what a core that was killed has left of it can be found. */
  name: string;
  /** The top of it; null: it is being made. */
  folder: string | null;
  /** The commit it began at; null without Git. */
  base: string | null;
  /** For a check: the maker's files as they were, as a tree of Git; null without Git. */
  tree: string | null;
}

export interface HelperRow extends Pick<HelperLine, 'name' | 'role' | 'goalId' | 'how' | 'asks' | 'beganAt' | 'endedAt'> {
  /** That of its chat. */
  id: string;
  parentChatId: string;
  /** It was asked for with a folder of its own; a reader or breaker has one in any case. */
  ownFolder: boolean;
  task: string;
  asked: string;
  askedIn: string | null;
  run: number;
  /** `starting`: it has its place, and is not told its task yet. */
  state: HelperLine['state'] | 'starting';
  stopping: boolean;
  made: Made | null;
  askedAt: number;
  /** Where its rows stood when its present run began. */
  beganSeq: number | null;
}

/** All of an end that is known without Git. */
export interface End {
  how: NonNullable<HelperRow['how']>;
  run: number;
  took: number;
  /** Why it did not end well. */
  trouble: string | null;
  /** By a press on itself, not on its parent. */
  stoppedByPerson?: boolean;
  words: string;
  files: string[];
  commands: { command: string; state: string; exitCode: number | null }[];
}
export interface News {
  id: string;
  helperId: string;
  /** `end` has an `End` as its body, `question` the id of what is asked, `silent` since when. */
  kind: 'end' | 'question' | 'silent';
  body: unknown;
  /** `passed`: a question that went on to the person. */
  told: 'no' | 'handed' | 'yes' | 'passed';
  handedSeq: number | null;
  at: number;
}

/** For the line of a chat, as a part of its SELECT. */
export const helperLine = `(
  SELECT json_object(
    'name', name, 'role', role, 'goalId', goal_id, 'state', CASE state WHEN 'starting' THEN 'running' ELSE state END, 'how', how, 'asks', asks, 'beganAt', began_at, 'endedAt', ended_at,
    'place', CASE state WHEN 'waiting' THEN (SELECT count(*) FROM helpers AS one WHERE one.state = 'waiting' AND (one.asked_at, one.rowid) <= (helpers.asked_at, helpers.rowid)) END
  ) FROM helpers WHERE id = chats.id
)`;

export function helpersOf(base: Base) {
  const { sql, inOne, tell } = base;
  const table = tableOf<HelperRow>(base, 'helpers', {
    id: 'plain',
    parentChatId: 'plain',
    goalId: 'plain',
    name: 'plain',
    role: 'plain',
    ownFolder: 'bool',
    task: 'plain',
    asked: 'plain',
    askedIn: 'plain',
    run: 'plain',
    state: 'plain',
    how: 'plain',
    asks: 'plain',
    stopping: 'bool',
    made: 'json',
    askedAt: 'plain',
    beganAt: 'plain',
    beganSeq: 'plain',
    endedAt: 'plain',
  });
  const news = tableOf<News>(base, 'helper_news', { id: 'plain', helperId: 'plain', kind: 'plain', body: 'json', told: 'plain', handedSeq: 'plain', at: 'plain' });
  const waiting = () => sql(`SELECT id FROM helpers WHERE state = 'waiting'`).all().map((row) => row.id as string);
  const inState = (states: string) => (): HelperRow[] => sql(`SELECT * FROM helpers WHERE state IN (${states}) ORDER BY asked_at, rowid`).all().map(table.read);
  const newsOfParent = (told: 'no' | 'handed') => (parentChatId: string): News[] =>
    sql(`SELECT helper_news.* FROM helper_news JOIN helpers ON helpers.id = helper_id WHERE parent_chat_id = ? AND told = '${told}' ORDER BY at, helper_news.rowid`).all(parentChatId).map(news.read);

  return {
    add(row: Omit<HelperRow, 'how' | 'asks' | 'stopping' | 'made' | 'beganAt' | 'beganSeq' | 'endedAt'>): void {
      inOne(() => {
        table.add(row);
        tell({ chats: [row.id] });
      });
    },
    change(id: string, part: Partial<Omit<HelperRow, 'id'>>): void {
      inOne(() => {
        table.change(id, part);
        // Those that wait have moved up.
        tell({ chats: part.state ? [id, ...waiting()] : [id] });
      });
    },
    get(id: string): HelperRow | null {
      const row = sql('SELECT * FROM helpers WHERE id = ?').get(id);
      return row ? table.read(row) : null;
    },
    /** The first asked for first. */
    ofParent: (chatId: string): HelperRow[] => sql('SELECT * FROM helpers WHERE parent_chat_id = ? ORDER BY rowid').all(chatId).map(table.read),
    waiting: inState(`'waiting'`),
    atWork: inState(`'starting', 'running'`),
    checks: (): HelperRow[] => sql(`SELECT * FROM helpers WHERE role IS NOT NULL AND state = 'ended'`).all().map(table.read),

    /** Ended before they began, with a folder that may have been made for them. */
    unbegun: (): HelperRow[] => sql(`SELECT * FROM helpers WHERE state = 'ended' AND began_at IS NULL AND made IS NOT NULL`).all().map(table.read),

    /** Known already, it stays as it is. */
    addNews({ id, helperId, kind, body, at }: Pick<News, 'id' | 'helperId' | 'kind' | 'body' | 'at'>): void {
      sql('INSERT OR IGNORE INTO helper_news (id, helper_id, kind, body, at) VALUES (?, ?, ?, ?, ?)').run(id, helperId, kind, JSON.stringify(body), at);
    },
    changeNews: (id: string, part: Pick<News, 'told'> & Partial<Pick<News, 'handedSeq'>>): void => void news.change(id, part),
    news(id: string): News | null {
      const row = sql('SELECT * FROM helper_news WHERE id = ?').get(id);
      return row ? news.read(row) : null;
    },
    /** What this parent does not know yet, oldest first. */
    untold: newsOfParent('no'),
    handed: newsOfParent('handed'),
    /** The parents somebody still has something to tell. */
    owed: (): string[] =>
      sql(`SELECT DISTINCT parent_chat_id AS id FROM helpers JOIN helper_news ON helper_id = helpers.id WHERE told IN ('no', 'handed')`).all().map((row) => row.id as string),
    lastEnd(id: string): News | null {
      const row = sql(`SELECT * FROM helper_news WHERE helper_id = ? AND kind = 'end' ORDER BY at DESC, rowid DESC LIMIT 1`).get(id);
      return row ? news.read(row) : null;
    },

    /** The rows a chat got after this place, without those of the agent's own helpers. */
    rowsAfter(chatId: string, seq: number): Item[] {
      const rows = sql(`
        SELECT items.* FROM items JOIN chats ON chats.id = chat_id
        WHERE chat_id = ? AND items.epoch = chats.epoch AND first_seq > ? AND parent IS NULL AND kind IN ('turn', 'words', 'act', 'said') ORDER BY first_seq
      `).all(chatId, seq);
      return rows.map(toItem);
    },
    /** Acts of a chat that ended after this place: by one of them an agent shows what it was given. */
    actsAfter(chatId: string, seq: number): ItemOf<'act'>[] {
      const rows = sql(`
        SELECT items.* FROM items JOIN chats ON chats.id = chat_id WHERE chat_id = ? AND items.epoch = chats.epoch AND last_seq > ? AND kind = 'act' AND open = 0
      `).all(chatId, seq);
      return rows.map(toItem) as ItemOf<'act'>[];
    },
  };
}
