import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, openSync } from 'node:fs';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { setImmediate as breathe } from 'node:timers/promises';

import { actsOf } from './acts.ts';
import { apiOf } from './api.ts';
import { asksOf } from './asks.ts';
import { asidesOf, chatsOf, draftsOf, projectsOf } from './chats.ts';
import { copyBefore, copyFor, isReadable } from './copies.ts';
import { creditsOf } from './credits.ts';
import { deedsOf, deedsSinceOf, editsOf, madeOf, othersAtWorkOf } from './deeds.ts';
import { deletedOf } from './deleted.ts';
import { devicesOf, pushSubscriptionsOf } from './devices.ts';
import { findingOf, searched } from './finding.ts';
import { foldingOf, type Grown } from './fold.ts';
import { goalChatsOf, goalsOf, proofsOf } from './goals.ts';
import { helpersOf } from './helpers.ts';
import { itemsOf } from './items.ts';
import { outboxOf } from './outbox.ts';
import { outsideWordsOf } from './outside-words.ts';
import { outsideOf } from './outside.ts';
import { planSpentOf } from './plan-spent.ts';
import { proposalsOf } from './proposals.ts';
import { planReadingsOf, settingsOf } from './settings.ts';
import { rulesOf } from './rules.ts';
import { scheduleRunsOf, schedulesOf } from './rounds.ts';
import { shownOf } from './shown.ts';
import { environmentRows, keyBeside, sealAll, sealWith, type Seal } from './seal.ts';
import { statsOf } from './stats.ts';
import { readableFrom, steps } from './steps.ts';
import { spaceOf } from './space.ts';
import { surfacesOf } from './surfaces.ts';

/** What one transaction changed of what clients see. `grown` is text at the end of rows, `itemIds` are rows to be read again. */
export interface Change {
  projects: string[];
  chats: string[];
  goals: string[];
  surfaces: string[];
  rows: { chatId: string; epoch: number; itemIds: string[]; grown: Grown[] }[];
}

/** What each part of the store works with. */
export interface Base {
  /** The prepared statement of this text, prepared once. What a write gives back is in bigints: `changes === 1n`. */
  sql(text: string): StatementSync;
  /** All of `work` or nothing of it; may be used within itself. `work` must not be async. */
  inOne<T>(work: () => T): T;
  /** Only within `inOne`: the listeners hear it after the commit. */
  tell(change: Partial<Change>): void;
  seal: Seal;
}

export type Store = ReturnType<typeof openStore>;

/** Without a name it is a file of SQLite's own that is gone when it is closed: a place to fold what is only looked at. */
export function openStore(file: string) {
  // The file holds conversations: made here first, so that nobody else can read it. SQLite gives its side files the same mode.
  if (file) closeSync(openSync(file, 'a', 0o600));
  const db = new DatabaseSync(file, { timeout: 5000, enableForeignKeyConstraints: true });
  let seal: Seal;
  try {
    seal = prepare(db, file);
    db.function('searched', { deterministic: true }, (text) => searched(text as string));
  } catch (error) {
    db.close();
    throw error;
  }

  const statements = new Map<string, StatementSync>();
  const listeners = new Set<(change: Change) => void>();
  let told: Partial<Change>[] = [];
  let depth = 0;

  const base: Base = {
    seal,
    sql(text) {
      let statement = statements.get(text);
      if (!statement) {
        statement = db.prepare(text);
        // `run` also reads the id of the last insert, which the search index sets beyond what a number holds: it would throw.
        if (statement.columns().length === 0) statement.setReadBigInts(true);
        statements.set(text, statement);
      }
      return statement;
    },
    inOne(work) {
      const outermost = depth === 0;
      const toldBefore = told.length;
      let result;
      db.exec(outermost ? 'BEGIN IMMEDIATE' : 'SAVEPOINT inner_work');
      depth++;
      try {
        result = work();
        db.exec(outermost ? 'COMMIT' : 'RELEASE inner_work');
      } catch (error) {
        told.length = toldBefore;
        // On a full disk SQLite may have rolled back by itself.
        if (db.isTransaction) db.exec(outermost ? 'ROLLBACK' : 'ROLLBACK TO inner_work; RELEASE inner_work');
        throw error;
      } finally {
        depth--;
      }
      if (outermost) spread();
      return result;
    },
    tell(change) {
      told.push(change);
    },
  };

  function spread() {
    if (told.length === 0) return;
    const parts = told;
    told = [];
    const ids = (name: 'projects' | 'chats' | 'goals' | 'surfaces') => [...new Set(parts.flatMap((part) => part[name] ?? []))];
    const change = { projects: ids('projects'), chats: ids('chats'), goals: ids('goals'), surfaces: ids('surfaces'), rows: parts.flatMap((part) => part.rows ?? []) };
    for (const listener of listeners) {
      try {
        listener(change);
      } catch (error) {
        // The write stands; whoever wrote must not take it for a failed one.
        console.error('A listener of the store failed:', error);
      }
    }
  }

  return {
    inOne: base.inOne,
    seal,
    /** Gives back what takes the listener off again. */
    onChange(listener: (change: Change) => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    close: () => db.close(),
    projects: projectsOf(base),
    shown: shownOf(base),
    deeds: deedsOf(base),
    edits: editsOf(base),
    deedsSince: deedsSinceOf(base),
    made: madeOf(base),
    othersAtWork: othersAtWorkOf(base),
    finding: findingOf(base),
    chats: chatsOf(base),
    drafts: draftsOf(base),
    asides: asidesOf(base),
    deleted: deletedOf(base),
    space: spaceOf(base, () => shrink(db)),
    ...itemsOf(base),
    ...foldingOf(base),
    outbox: outboxOf(base),
    outside: outsideOf(base),
    outsideWords: outsideWordsOf(base),
    asks: asksOf(base),
    acts: actsOf(base),
    rules: rulesOf(base),
    settings: settingsOf(base),
    /** The settings that hold an environment: `scope` is `all` or the id of a project. */
    environments: () => base.sql(environmentRows).all() as { scope: string; name: string }[],
    planReadings: planReadingsOf(base),
    planSpent: planSpentOf(base),
    devices: devicesOf(base),
    pushSubscriptions: pushSubscriptionsOf(base),
    goals: goalsOf(base),
    goalChats: goalChatsOf(base),
    proofs: proofsOf(base),
    surfaces: surfacesOf(base),
    api: apiOf(base),
    schedules: schedulesOf(base),
    scheduleRuns: scheduleRunsOf(base),
    credits: creditsOf(base),
    stats: statsOf(base),
    helpers: helpersOf(base),
    proposals: proposalsOf(base),
  };
}

function prepare(db: DatabaseSync, file: string): Seal {
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  if (!isReadable(db, steps.length)) {
    const copy = copyFor(file, steps.length);
    const wayBack = copy ? ` Or go back to ${copy}, the copy of before the update: docs/details.md says how.` : '';
    throw new Error(`${file} was written by a newer CinderTrack (version ${version}, this one knows ${steps.length}). Update CinderTrack to open it.${wayBack}`);
  }
  // A file of SQLite's own is gone when it is closed, and so may its key be.
  const seal = sealWith(file ? keyBeside(file) : randomBytes(32));
  if (version > 0 && version < steps.length) copyBefore(db, file, version, seal);
  // Only a file without tables learns it by being told: so it can become smaller in steps.
  if (version === 0) db.exec(inSteps);
  db.exec('PRAGMA journal_mode = WAL');
  for (const [done, step] of steps.entries()) {
    if (done < version) continue;
    // Closing the file after a failure rolls an open transaction back.
    db.exec(`BEGIN IMMEDIATE; ${step}; PRAGMA user_version = ${done + 1}; COMMIT`);
  }
  // For an older one that is to open it once more.
  if (version <= steps.length) db.exec(`PRAGMA application_id = ${readableFrom}`);
  if (version > 0) sealOld(db, seal);
  else db.exec(isSealed);
  signOutLost(db, seal);
  return seal;
}

const isSealed = `INSERT OR REPLACE INTO settings (scope, name, value) VALUES ('all', 'sealed', 'true')`;
const inSteps = 'PRAGMA auto_vacuum = INCREMENTAL';
/** The core answers nobody for so long at a time. */
const stepMs = 10;

/** Gives back to the disk what deleted rows have left, bit by bit. */
async function shrink(db: DatabaseSync): Promise<void> {
  const read = (name: string) => Number(Object.values(db.prepare(`PRAGMA ${name}`).get()!)[0]);
  // A file of before has to be written anew once, in one piece.
  if (read('auto_vacuum') === 0) return db.exec(`${inSteps}; VACUUM`);
  for (let pages = 256, left = Infinity; db.isOpen; await breathe()) {
    const began = performance.now();
    // Another transaction may have the file, or a reader the holes: the next deleting tries again.
    db.exec(`PRAGMA incremental_vacuum(${pages})`);
    const now = read('freelist_count');
    if (now === 0 || now >= left) return;
    left = now;
    pages = Math.max(32, Math.min(pages * 2, Math.round((pages * stepMs) / (performance.now() - began))));
  }
}

/** What stood in plain letters is gone from the whole file once it was written anew: until that went well, it is done at each start. */
function sealOld(db: DatabaseSync, seal: Seal): void {
  const isClean = db.prepare(`SELECT 1 FROM settings WHERE scope = 'all' AND name = 'sealed'`).get() !== undefined;
  if (!sealAll(db, seal) && isClean) return;
  try {
    db.exec(`${inSteps}; VACUUM; PRAGMA wal_checkpoint(TRUNCATE)`);
    db.exec(isSealed);
  } catch (error) {
    console.error('Keys and tokens are sealed now, but the database could not be written anew, so parts of old ones may still stand in it. It is tried again at the next start:', error);
  }
}

/** Without the half of its sign-in that only its page has, a device would get in with a cookie alone. So it signs in anew. */
function signOutLost(db: DatabaseSync, seal: Seal): void {
  for (const { id, page_key: key } of db.prepare('SELECT id, page_key FROM devices WHERE page_key IS NOT NULL').all()) {
    if (seal.open(key as string) === null) db.prepare('DELETE FROM devices WHERE id = ?').run(id!);
  }
}
