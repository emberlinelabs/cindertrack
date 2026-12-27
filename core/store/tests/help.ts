import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';

import type { AgentEvent, NumberedEvent } from '../../../protocol/events.ts';
import { openStore, type Store } from '../open.ts';

export const options = { model: null, effort: null, permission: 'ask', fast: false } as const;

export function freshFile(t: TestContext): string {
  const folder = mkdtempSync(path.join(tmpdir(), 'cindertrack-store-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return path.join(folder, 'store.db');
}

export function addChat(store: Store, id = 'c', part = {}): void {
  if (store.projects.list().length === 0) store.projects.add({ id: 'p', name: 'P', path: '/w', missing: false });
  store.chats.add({ id, projectId: 'p', title: id, adapter: 'scripted', options, folder: '/w', createdAt: 1, ...part });
}

/** A store with one chat, `c`, whose runner has begun to write. */
export function freshStore(t: TestContext): Store {
  const store = openStore(freshFile(t));
  t.after(() => store.close());
  addChat(store);
  store.beginRun('c', 'run-1');
  return store;
}

/** Numbers events as a runner does; `at` is the seq times 1000. */
export const numbered = (events: AgentEvent[], from = 1): NumberedEvent[] =>
  events.map((event, index) => ({ seq: from + index, at: (from + index) * 1000, event }));

/** Folds events as they come next in the file of the chat's runner. */
export function tell(store: Store, ...events: AgentEvent[]) {
  const chat = store.chats.get('c')!;
  return store.foldEvents('c', chat.epoch, numbered(events, chat.runnerSeq + 1));
}

export const began = (turnId = 't1'): AgentEvent => ({ type: 'turn-began', turnId });
export const over = (turnId = 't1'): AgentEvent => ({ type: 'turn-over', turnId, how: 'done' });
export const says = (itemId: string, add: string): AgentEvent => ({ type: 'words', itemId, who: 'agent', add });

export const rows = (store: Store, chatId = 'c') => store.olderRows(chatId, Number.MAX_SAFE_INTEGER, 100_000).items;
