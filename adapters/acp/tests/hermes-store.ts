import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

type Row = Record<string, SQLInputValue>;

/** A store as Hermes 1.0.8 writes it, with the columns that are read here. */
export function storeIn(hermesHome: string) {
  mkdirSync(hermesHome, { recursive: true });
  const db = new DatabaseSync(path.join(hermesHome, 'state.db'), { timeout: 5_000 });
  db.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, source TEXT NOT NULL, created_source TEXT, model TEXT, billing_provider TEXT, model_config TEXT, parent_session_id TEXT, started_at REAL NOT NULL, ended_at REAL, end_reason TEXT,
      message_count INTEGER DEFAULT 0, input_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0, cache_read_tokens INTEGER DEFAULT 0, cache_write_tokens INTEGER DEFAULT 0, cwd TEXT, title TEXT,
      last_activity_at REAL, archived INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT, api_content TEXT, tool_call_id TEXT, tool_calls TEXT, tool_name TEXT,
      timestamp REAL NOT NULL, reasoning TEXT, reasoning_content TEXT, _compressed_summary INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, compacted INTEGER NOT NULL DEFAULT 0,
      display_kind TEXT, display_metadata TEXT, message_uid TEXT);
    CREATE TABLE IF NOT EXISTS session_admissions (seq INTEGER PRIMARY KEY AUTOINCREMENT, admission_id TEXT NOT NULL UNIQUE, target_session_id TEXT NOT NULL, status TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS worker_executions (execution_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, status TEXT NOT NULL);`);
  const put = (table: string, row: Row) => {
    const names = Object.keys(row);
    return Number(db.prepare(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...Object.values(row)).lastInsertRowid);
  };
  /** Seconds, with a fraction, as they stand there. */
  let clock = 1_000.5;
  return {
    db,
    session: (id: string, row: Row = {}) => put('sessions', { id, source: 'local', created_source: 'acp', cwd: '/work', started_at: 1_000, message_count: 1, ...row }),
    message: (session_id: string, role: string, content: string | null, row: Row = {}) => put('messages', { session_id, role, content, timestamp: clock++, message_uid: crypto.randomUUID().replaceAll('-', ''), ...row }),
    turn: (session: string, status: string) => put('session_admissions', { admission_id: crypto.randomUUID(), target_session_id: session, status }),
    calls: (...calls: [id: string, name: string, args: object][]) => JSON.stringify(calls.map(([id, name, args]) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }))),
  };
}
