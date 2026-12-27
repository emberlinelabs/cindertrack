import { act as inReact } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import type { Goal, GoalLine } from '../../../protocol/goals.ts';
import type { ChatLine } from '../../../protocol/wire.ts';
import { go } from '../../frame/place.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { coreOf } from '../../settings/tests/help.ts';

/** A page with goals of the chat `c`, over a socket and a `fetch` that the test answers. */
export function world() {
  beforeEach(() => {
    sessionStorage.clear();
    go({ view: 'chat', chatId: 'c' });
    openLive({ open: openFake });
  });
  afterEach(() => {
    closeLive();
    vi.unstubAllGlobals();
  });
  return {
    shows(goals: GoalLine[], chats: ChatLine[] = [chatLine('c')]): void {
      inReact(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [], chats, goals, gone: [] }));
    },
    tells(goals: GoalLine[]): void {
      inReact(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects: [], chats: [], goals, gone: [] }));
    },
    core: (goals: Goal[], more: Record<string, unknown> = {}) =>
      coreOf({ '/api/chats/c/goals': { level: 'thorough', used: 0.031, cap: 0.08 }, '/api/agents': { agents: [], first: null }, '/api/rounds': { schedules: [] }, ...Object.fromEntries(goals.map((goal) => [`/api/goals/${goal.id}`, goal])), ...more }),
    actions: () => FakeSocket.last.of('do').map(({ action }) => action),
    answers(error?: { code: string; text: string }): Promise<void> {
      const { id } = FakeSocket.last.of('do').at(-1)!;
      return inReact(async () => void FakeSocket.last.says({ type: 'did', id, ...(error && { error }) }));
    },
  };
}
