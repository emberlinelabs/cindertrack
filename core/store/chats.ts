import type { Aside } from '../../protocol/services.ts';
import type { StartInput } from '../../protocol/commands.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import type { ChatLine, ProjectLine, Spot } from '../../protocol/wire.ts';
import { helperLine } from './helpers.ts';
import type { Base } from './open.ts';
import { beforeItsTurn, inQueue, inTurn, isWaiting, queueOrder } from './outbox.ts';
import { ownGoalOf } from './own-goal.ts';
import { tableOf } from './table.ts';

type Told<Type extends AgentEvent['type']> = Omit<Extract<AgentEvent, { type: Type }>, 'type'>;

/** A chat as its row holds it: the line of a list, without what stands in `outbox` and `drafts`, and what only the core needs. */
export interface Chat extends Omit<ChatLine, 'queue' | 'given' | 'isBeginning' | 'draft' | 'cursor' | 'helper' | 'stuck' | 'cameFrom' | 'folders' | 'leftFolder' | 'proposed' | 'suggested' | 'isBeside' | 'wentBack' | 'issue' | 'muted' | 'inTerminal' | 'ownGoal' | 'isUp' | 'goesOnAt'> {
  /** For one with a worktree of its own: the branch that was cut from. */
  cutFrom: string | null;
  /** The agent's own id of the conversation, to resume it. */
  agentSession: string | null;
  /** The model the agent says it uses; `options.model` is what was asked for. */
  model: string | null;
  limits: Told<'limits'>['limits'] | null;
  nativeGoal: Told<'native-goal'> | null;
  /** What its first runner began with, so that later ones begin the same: anything else would throw its prompt cache away. Only what the person asks for changes it, and an update with other tools. */
  start: (Pick<StartInput, 'skills' | 'helpers' | 'layers' | 'creditLines' | 'serversOff' | 'preface' | 'begunWith' | 'moreFolders' | 'as'> & { toolNames: string[]; /** The `seq` of the chat when other words came than its session was begun with. */ wordsSince?: number; /** The runner of the build that last looked at them; '': they are to be looked at anew. */ program?: string; /** That of what it was begun as, where the person chose none. */ model?: string }) | null;
  /** The next runner makes a branch of this session that ends with the row `upTo`, or with all of it; null: it goes on with `agentSession`. */
  resumeFrom: { agentSession: string; upTo: string | null } | null;
  /** A limit stopped it: when it goes on by itself, and how often in a row it has. */
  goesOnAt: number | null;
  goesOnTries: number;
  /** Its context is being folded by our own order (`early-fold.ts`): from the order to the end of that turn. */
  foldsEarly: boolean;
  /** The last message in it when that was last looked at: it is done once for each rest. */
  foldedAfter: string | null;
  /** When the person last did something with it, beside what its agent did (`changedAt`). */
  touchedAt: number | null;
  epoch: number;
  /** The highest seq of its rows. */
  seq: number;
  /** The row of the turn that runs. */
  turnId: string | null;
  runId: string | null;
  /** The last seq of that run's file that is in the rows. */
  runnerSeq: number;
  /** No runner lives, or none was ever begun. */
  runOver: boolean;
  /** Its options have changed and the runner could not take that. */
  runStale: boolean;
}

/** What only the folding may write. */
type Folding = 'epoch' | 'seq' | 'turnId' | 'runId' | 'runnerSeq' | 'runOver';
export type NewChat = Pick<Chat, 'id' | 'projectId' | 'title' | 'adapter' | 'options' | 'folder' | 'createdAt'> & Partial<Omit<Chat, Folding>>;

/** What a chat holds of its agent's session, once it has none any more: the next message begins one. */
export const noSession = { agentSession: null, resumeFrom: null, warmUntil: null, context: null, nativeGoal: null } satisfies Partial<Chat>;

/** The setting of a branch that says where it came from, and what its name was made of. */
export const cameFrom = 'came-from';
/** The setting of a chat: folders beside its own that its agent may work in too. */
export const furtherFolders = 'more-folders';
/** The setting of a chat: what the person may want to write next, by its agent. */
export const suggested = 'suggested';
/** The setting of a chat that was begun only to ask something beside another one. */
export const askedBeside = 'asked-beside';
/** The setting of a chat whose own folder went with a merge, until its agent has begun anew. */
export const leftFolder = 'left-folder';
/** The setting of a chat that went back: what it was before (`way-again.ts`). */
export const wentBack = 'went-back';
/** The setting of a chat: the issue it works on. */
export const issueOf = 'issue';
/** The setting of a chat that is not to ring. */
export const muted = 'muted';
/** The setting of a chat whose agent's own program runs beside it. */
export const inTerminal = 'in-terminal';

export const chatTable = (base: Base) =>
  tableOf<Chat>(base, 'chats', {
    id: 'plain',
    projectId: 'plain',
    parentChatId: 'plain',
    title: 'plain',
    adapter: 'plain',
    options: 'json',
    folder: 'plain',
    branch: 'plain',
    state: 'plain',
    doing: 'json',
    writing: 'bool',
    since: 'plain',
    background: 'json',
    warmUntil: 'plain',
    context: 'json',
    queueHeld: 'bool',
    unread: 'bool',
    pinned: 'bool',
    sleepsUntil: 'plain',
    archivedAt: 'plain',
    createdAt: 'plain',
    changedAt: 'plain',
    cutFrom: 'plain',
    agentSession: 'plain',
    model: 'plain',
    limits: 'json',
    nativeGoal: 'json',
    start: 'json',
    resumeFrom: 'json',
    goesOnAt: 'plain',
    goesOnTries: 'plain',
    keepsWhole: 'bool',
    compared: 'plain',
    foldsEarly: 'bool',
    foldedAfter: 'plain',
    touchedAt: 'plain',
    epoch: 'plain',
    seq: 'plain',
    turnId: 'plain',
    runId: 'plain',
    runnerSeq: 'plain',
    runOver: 'bool',
    runStale: 'bool',
    note: 'plain',
  });

// These three are asked after every change of a chat, so each has its index.
export const nextAlarm = `
  SELECT min(at) AS at FROM (
    SELECT min(sleeps_until) AS at FROM chats WHERE sleeps_until IS NOT NULL UNION ALL SELECT min(goes_on_at) FROM chats WHERE goes_on_at IS NOT NULL
  )
`;
export const dueBy = 'SELECT * FROM chats WHERE sleeps_until <= ?1 OR goes_on_at <= ?1';
export const warmAndLarge = `
  SELECT * FROM (
    SELECT *, (SELECT item_id FROM items WHERE chat_id = chats.id AND epoch = chats.epoch AND kind = 'words' AND body ->> '$.who' = 'person' ORDER BY first_seq DESC LIMIT 1) AS last_message
    FROM chats WHERE warm_until > ?1 AND context ->> '$.used' > ?2 AND turn_id IS NULL AND background = '[]' AND archived_at IS NULL AND parent_chat_id IS NULL
      AND keeps_whole = 0 AND folds_early = 0 AND goes_on_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM asks WHERE chat_id = chats.id AND state = 'open')
      AND NOT EXISTS (SELECT 1 FROM goals WHERE lead_chat_id = chats.id AND state IN ('needs-you', 'landing'))
  ) WHERE folded_after IS NOT last_message
`;

export function chatsOf(base: Base) {
  const { sql, inOne, tell } = base;
  const table = chatTable(base);

  const lineColumns = `chats.*,
    (SELECT json_group_array(json(iif(message ->> '$.from' = 'person', json_remove(message, '$.from'), message)) ORDER BY ${queueOrder}) FROM outbox WHERE chat_id = chats.id AND ${inQueue}) AS queue,
    (SELECT json_group_array(id ORDER BY place) FROM outbox WHERE chat_id = chats.id AND ${inTurn}) AS given,
    (chats.turn_id IS NULL AND EXISTS (SELECT 1 FROM outbox WHERE chat_id = chats.id AND ${beforeItsTurn})) AS is_beginning,
    (SELECT json_object('text', text, 'files', json(files), 'at', at) FROM drafts WHERE chat_id = chats.id) AS draft,
    ${helperLine} AS helper,
    (SELECT value FROM settings WHERE scope = chats.id AND name = '${furtherFolders}') AS folders,
    (SELECT value ->> '$' FROM settings WHERE scope = chats.id AND name = '${suggested}') AS suggested,
    (SELECT value FROM settings WHERE scope = chats.id AND name = '${askedBeside}') AS is_beside,
    EXISTS (SELECT 1 FROM settings WHERE scope = chats.id AND name = '${leftFolder}') AS left_folder,
    (SELECT json_object('chatId', origin.id, 'title', origin.title, 'itemId', value ->> '$.itemId') FROM settings JOIN chats AS origin ON origin.id = value ->> '$.chatId' WHERE scope = chats.id AND name = '${cameFrom}') AS came_from,
    (SELECT json_group_array(json_object('id', id, 'title', title) ORDER BY at, id) FROM proposals WHERE chat_id = chats.id AND ended_at IS NULL) AS proposed,
    (SELECT value FROM settings WHERE scope = chats.id AND name = '${issueOf}') AS issue,
    EXISTS (SELECT 1 FROM settings WHERE scope = chats.id AND name = '${muted}') AS is_muted,
    EXISTS (SELECT 1 FROM settings WHERE scope = chats.id AND name = '${inTerminal}') AS in_terminal,
    (SELECT json_object('at', value ->> '$.at', 'turns', value ->> '$.turns', 'files', json(iif(value ->> '$.step' IS NULL, 'false', 'true'))) FROM settings
      WHERE scope = chats.id AND name = '${wentBack}' AND value ->> '$.epoch' = chats.epoch AND value ->> '$.adapter' = chats.adapter AND value ->> '$.folder' = chats.folder
        AND NOT EXISTS (SELECT 1 FROM items WHERE chat_id = chats.id AND items.epoch = chats.epoch AND first_seq > value ->> '$.seq' AND kind IN ('words', 'turn'))) AS went_back`;

  function toLine(row: Record<string, unknown>): ChatLine {
    const {
      agentSession, model, limits, nativeGoal, start, resumeFrom, goesOnAt, goesOnTries, foldsEarly, foldedAfter, touchedAt, epoch, seq, turnId, runId, runnerSeq, runOver, runStale,
      ...shown
    } = table.read(row);
    const ownGoal = ownGoalOf(nativeGoal);
    return {
      ...shown,
      // What it is made of is asked for by whoever looks at it (`/api/chats/:id/stats`).
      context: shown.context && { used: shown.context.used, size: shown.context.size },
      cursor: { epoch, seq },
      queue: JSON.parse(row.queue as string),
      ...(row.given !== '[]' && { given: JSON.parse(row.given as string) }),
      ...(Boolean(row.is_beginning) && { isBeginning: true }),
      draft: row.draft === null ? null : JSON.parse(row.draft as string),
      ...(row.helper !== null && { helper: JSON.parse(row.helper as string) }),
      ...(row.folders !== null && row.folders !== '[]' && { folders: JSON.parse(row.folders as string) }),
      ...(row.is_beside !== null && { isBeside: true }),
      ...(Boolean(row.left_folder) && { leftFolder: true }),
      ...(row.came_from !== null && { cameFrom: JSON.parse(row.came_from as string) }),
      ...(row.suggested !== null && { suggested: row.suggested as string }),
      ...(row.proposed !== '[]' && { proposed: JSON.parse(row.proposed as string) }),
      ...(row.went_back !== null && { wentBack: JSON.parse(row.went_back as string) }),
      ...(row.issue !== null && { issue: JSON.parse(row.issue as string) }),
      ...(Boolean(row.is_muted) && { muted: true as const }),
      ...(Boolean(row.in_terminal) && { inTerminal: true as const }),
      ...(ownGoal && { ownGoal }),
      ...(goesOnAt !== null && { goesOnAt }),
      // A stale one goes before the next message, unless something behind the turn still hangs on it.
      // shortcut: what an adapter says before its program is there counts too, such as that Claude's library is being fetched; the talk says that then.
      ...(!runOver && runnerSeq > 0 && (!runStale || shown.background.length > 0) && { isUp: true as const }),
    };
  }

  return {
    /** All that were begun with this account of an agent (`accounts.ts`). */
    withAccount: (adapter: string, account: string): { id: string; isBusy: boolean }[] =>
      sql(`SELECT id, turn_id IS NOT NULL OR background <> '[]' AS busy FROM chats WHERE adapter = ? AND options ->> '$.account' = ?`).all(adapter, account).map(({ id, busy }) => ({ id: id as string, isBusy: busy === 1 })),
    add(chat: NewChat): void {
      inOne(() => {
        table.add({ changedAt: chat.createdAt, ...chat });
        tell({ chats: [chat.id] });
      });
    },
    change(id: string, part: Partial<Omit<Chat, Folding | 'id'>>): boolean {
      return inOne(() => {
        const changed = table.change(id, part);
        if (changed) tell({ chats: [id] });
        return changed;
      });
    },
    /** A setting that stands in its line has changed. */
    tellAgain(id: string): void {
      inOne(() => tell({ chats: [id] }));
    },
    get(id: string): Chat | null {
      const row = sql('SELECT * FROM chats WHERE id = ?').get(id);
      return row ? table.read(row) : null;
    },
    /** All chats, archived ones too, or those of `ids`; the last changed first. */
    lines(ids?: string[]): ChatLine[] {
      const rows = ids
        ? sql(`SELECT ${lineColumns} FROM chats WHERE id IN (SELECT value FROM json_each(?)) ORDER BY changed_at DESC`).all(JSON.stringify(ids))
        : sql(`SELECT ${lineColumns} FROM chats ORDER BY changed_at DESC`).all();
      return rows.map(toLine);
    },
    /** The branch that the one in this folder was cut from, and the chat it was cut for: the first of those that work there, or in a part of it. */
    cutFor(folder: string): { branch: string; chatId: string } | null {
      const row = sql(`
        SELECT cut_from AS branch, id AS chatId FROM chats WHERE cut_from IS NOT NULL AND (folder = ?1 OR substr(folder, 1, length(?1) + 1) = ?1 || '/')
        ORDER BY created_at LIMIT 1
      `).get(folder);
      return (row as { branch: string; chatId: string } | undefined) ?? null;
    },
    /** Whose agent works or asks, or whose goal waits for the person or goes on without them. */
    living(): string[] {
      return idsOf(sql(`
        SELECT id FROM chats WHERE archived_at IS NULL AND (state IN ('asking', 'working') OR background <> '[]'
          OR id IN (SELECT lead_chat_id FROM goals WHERE state IN ('needs-you', 'working', 'landing')))
        ORDER BY changed_at DESC
      `).all());
    },
    /** What a person would miss at the top of the list, and the last chat of each project: new answers first. */
    near(now: number): string[] {
      return idsOf(sql(`
        SELECT id FROM chats WHERE archived_at IS NULL AND (unread = 1 OR pinned = 1 OR warm_until > ?1 OR sleeps_until > ?1
          OR id IN (SELECT chat_id FROM outbox WHERE ${inQueue})
          OR id IN (SELECT lead_chat_id FROM goals WHERE ended_at IS NULL) OR native_goal ->> '$.stands' <> 'reached'
          OR id IN (SELECT id FROM (SELECT id, max(changed_at) FROM chats WHERE archived_at IS NULL GROUP BY project_id)))
        ORDER BY unread DESC, pinned DESC, changed_at DESC
      `).all(now));
    },
    /** A part of the list from behind a place, the last changed first; of archived ones the last put away. Helpers that were put away with their parent are left out. */
    spots({ isAway, projectId, without }: { isAway: boolean; projectId: string | null; /** Projects. */ without: string[] }, after: Spot | null, limit: number): Spot[] {
      const by = isAway ? 'archived_at' : 'changed_at';
      return sql(`
        SELECT id, ${by} AS at FROM chats
        WHERE ${isAway ? 'archived_at IS NOT NULL AND (SELECT archived_at FROM chats AS up WHERE up.id = chats.parent_chat_id) IS NULL' : 'archived_at IS NULL'}
          AND (?1 IS NULL OR project_id = ?1) AND project_id NOT IN (SELECT value FROM json_each(?2)) AND (?3 IS NULL OR (${by}, id) < (?3, ?4))
        ORDER BY ${by} DESC, id DESC LIMIT ?5
      `).all(projectId, JSON.stringify(without), after?.at ?? null, after?.id ?? null, limit).map(({ id, at }) => ({ id: id as string, at: at as number }));
    },
    /** The chats these are helpers of, however far up, and of each chat its last helpers. */
    around(ids: string[]): string[] {
      const above = idsOf(sql(`
        WITH RECURSIVE above (id) AS (SELECT parent_chat_id FROM chats WHERE id IN (SELECT value FROM json_each(?)) UNION SELECT parent_chat_id FROM chats JOIN above USING (id))
        SELECT id FROM above WHERE id IS NOT NULL
      `).all(JSON.stringify(ids)));
      // shortcut: of more than 50 helpers of one chat only the last are told, so their count stops there; needed once a lead has that many.
      const below = idsOf(sql(`
        WITH RECURSIVE below (id) AS (
          SELECT value FROM json_each(?)
          UNION
          SELECT helpers.id FROM below JOIN chats AS helpers ON helpers.parent_chat_id = below.id AND helpers.archived_at IS NULL
            AND helpers.id IN (SELECT id FROM chats WHERE parent_chat_id = below.id AND archived_at IS NULL ORDER BY changed_at DESC LIMIT 50)
        )
        SELECT id FROM below
      `).all(JSON.stringify([...ids, ...above])));
      return [...new Set([...above, ...below])];
    },
    /** These chats and all their helpers, helpers of helpers too. */
    family(ids: string[]): string[] {
      return sql(`
        WITH RECURSIVE family (id) AS (SELECT value FROM json_each(?) UNION SELECT chats.id FROM family JOIN chats ON parent_chat_id = family.id)
        SELECT id FROM family
      `).all(JSON.stringify(ids)).map((row) => row.id as string);
    },
    /** The chat, the one it helps, and so on up. */
    lineage(id: string): string[] {
      return sql(`
        WITH RECURSIVE up (id) AS (SELECT ? UNION SELECT parent_chat_id FROM up JOIN chats ON chats.id = up.id WHERE parent_chat_id IS NOT NULL)
        SELECT id FROM up
      `).all(id).map((row) => row.id as string);
    },
    /** Those with a runner, or with something a runner has to be told. */
    /** Those whose turn runs. */
    atWork: (): string[] => sql('SELECT id FROM chats WHERE turn_id IS NOT NULL').all().map((row) => row.id as string),
    busy(): string[] {
      return sql(`
        SELECT id FROM chats WHERE run_over = 0
        UNION SELECT chat_id FROM outbox WHERE state = 'going'
        UNION SELECT chat_id FROM outbox WHERE ${isWaiting} AND (not_before = 0 OR (SELECT queue_held FROM chats WHERE id = chat_id) = 0)
      `).all().map((row) => row.id as string);
    },
    /** The agent itself is in the middle of an act; what helpers and the background do does not count. */
    isActing(id: string): boolean {
      return sql(`
        SELECT 1 FROM items JOIN chats ON chats.id = items.chat_id
        WHERE items.chat_id = ? AND items.epoch = chats.epoch AND kind = 'act' AND open = 1 AND parent IS NULL
          AND item_id NOT IN (SELECT value ->> '$.itemId' FROM json_each(chats.background) WHERE value ->> '$.itemId' IS NOT NULL)
        LIMIT 1
      `).get(id) !== undefined;
    },
    /** At rest with more than `most` tokens in a cache that is warm still, and nobody has to answer anything. `lastMessage`: the row of the last one a person, or the app, wrote in it. */
    warmAndLarge(at: number, most: number): (Chat & { lastMessage: string | null })[] {
      return sql(warmAndLarge).all(at, most).map((row) => ({ ...table.read(row), lastMessage: row.last_message as string | null }));
    },
    /** Those that could be put away, for nobody touched them since: at rest, not pinned, without a question, words that wait, or a goal that is open. `id`: only this one, if it is one of them. */
    untouched(since: number, id?: string): Chat[] {
      return sql(`
        SELECT * FROM chats WHERE ${id === undefined ? '' : 'id = ?2 AND '}archived_at IS NULL AND parent_chat_id IS NULL AND pinned = 0 AND turn_id IS NULL AND background = '[]' AND state NOT IN ('asking', 'working')
          AND max(changed_at, coalesce(touched_at, created_at)) < ?1 AND (sleeps_until IS NULL OR sleeps_until < ?1)
          AND goes_on_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM asks WHERE chat_id = chats.id AND state = 'open')
          AND NOT EXISTS (SELECT 1 FROM drafts WHERE chat_id = chats.id)
          AND NOT EXISTS (SELECT 1 FROM outbox WHERE chat_id = chats.id AND ${inQueue})
          AND NOT EXISTS (SELECT 1 FROM goals WHERE lead_chat_id = chats.id AND ended_at IS NULL)
      `).all(since, ...(id === undefined ? [] : [id])).map(table.read);
    },
    /** When the next one wakes by itself: from its sleep, or from a limit. */
    nextAlarm: () => sql(nextAlarm).get()!.at as number | null,
    due: (at: number): Chat[] => sql(dueBy).all(at).map(table.read),
  };
}

const idsOf = (rows: Record<string, unknown>[]) => rows.map(({ id }) => id as string);
export function asidesOf({ sql, inOne }: Base) {
  const read = (row: Record<string, unknown>) => ({ id: row.id, projectId: row.project_id, text: row.text, files: JSON.parse(row.files as string), at: row.at }) as Aside;
  return {
    /** Newest first. */
    list: (projectId: string): Aside[] => sql('SELECT * FROM asides WHERE project_id = ? ORDER BY at DESC').all(projectId).map(read),
    add({ id, projectId, text, files, at }: Aside): void {
      sql('INSERT INTO asides (id, project_id, text, files, at) VALUES (?, ?, ?, ?, ?)').run(id, projectId, text, JSON.stringify(files), at);
    },
    /** Null: somebody else has it. */
    take: (id: string): Aside | null =>
      inOne(() => {
        const row = sql('DELETE FROM asides WHERE id = ? RETURNING *').get(id);
        return row ? read(row) : null;
      }),
  };
}

export function draftsOf({ sql, inOne, tell }: Base) {
  return {
    get(chatId: string): ChatLine['draft'] {
      const row = sql('SELECT text, files, at FROM drafts WHERE chat_id = ?').get(chatId);
      return row ? { text: row.text as string, files: JSON.parse(row.files as string), at: row.at as number } : null;
    },
    /** An empty draft is no draft. */
    set(chatId: string, draft: NonNullable<ChatLine['draft']>): void {
      inOne(() => {
        if (draft.text === '' && draft.files.length === 0) sql('DELETE FROM drafts WHERE chat_id = ?').run(chatId);
        else sql('INSERT OR REPLACE INTO drafts (chat_id, text, files, at) VALUES (?, ?, ?, ?)').run(chatId, draft.text, JSON.stringify(draft.files), draft.at);
        tell({ chats: [chatId] });
      });
    },
  };
}

/** `far`: it lies in this folder of another computer, which its id names (`hands/far.ts`). Then `path` is an empty folder of ours, so that nobody takes one of this computer for it. */
export interface KeptProject extends ProjectLine {
  far?: string;
}

export function projectsOf(base: Base) {
  const { sql, inOne, tell } = base;
  const table = tableOf<Omit<KeptProject, 'icon'>>(base, 'projects', { id: 'plain', name: 'plain', path: 'plain', missing: 'bool', sign: 'maybe', place: 'maybe', far: 'maybe' });
  /** Found in their folders, and found anew after a start: they stand in no table. */
  const icons = new Map<string, NonNullable<ProjectLine['icon']>>();
  return {
    add(project: KeptProject): void {
      inOne(() => {
        table.add(project);
        tell({ projects: [project.id] });
      });
    },
    /** Null takes a sign away. */
    change(id: string, part: Partial<Omit<ProjectLine, 'id' | 'sign' | 'icon' | 'place'>> & { sign?: string | null }): boolean {
      return inOne(() => {
        const changed = table.change(id, part as Partial<ProjectLine>);
        if (changed) tell({ projects: [id] });
        return changed;
      });
    },
    setIcon(id: string, icon: ProjectLine['icon'] | null): void {
      const was = icons.get(id);
      if (was?.path === icon?.path && was?.version === icon?.version) return;
      if (icon) icons.set(id, icon);
      else icons.delete(id);
      inOne(() => tell({ projects: [id] }));
    },
    list(): KeptProject[] {
      return sql('SELECT * FROM projects ORDER BY place IS NULL, place, name').all().map(table.read).map((line): KeptProject => (icons.has(line.id) ? { ...line, icon: icons.get(line.id)! } : line));
    },
    /** These stand first, in this order; an empty list gives the order back to what was used last. */
    order(ids: string[]): void {
      inOne(() => {
        const all = sql('SELECT id FROM projects').all().map(({ id }) => id as string);
        for (const id of all) sql('UPDATE projects SET place = ? WHERE id = ?').run(ids.includes(id) ? ids.indexOf(id) : null, id);
        tell({ projects: all });
      });
    },
  };
}
