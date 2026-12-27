import type { AgentEvent } from '../../protocol/events.ts';
import { closeTail } from './growing.ts';
import { isFields } from './pointers.ts';

/** All of a write is read anew each time it is shown, so a long one is shown more seldom. */
const lettersPerMs = 200;

interface Write {
  text: string;
  /** Its surface, once there was something to show. */
  surfaceId: string | undefined;
  /** Its call has come, or a piece of it is missing. What still comes of it is late. */
  isOver: boolean;
  timer: NodeJS.Timeout | undefined;
}

/** Puts the pieces of what agents are writing together, for as long as they write it. Nothing of it is kept anywhere else. */
export function writesOf(ports: {
  /** Shows the input as far as it has come; gives back the surface, undefined as long as there is nothing to see. */
  show(write: { chatId: string; itemId: string }, text: string, surfaceId: string | undefined): string | undefined;
  /** How long after a piece it is shown anew. */
  pauseOf(surfaceId: string | undefined): number;
  /** What was shown of it goes. */
  end(surfaceId: string): void;
  /** Of all that one chat writes at a time. */
  mostLetters: number;
}) {
  const writes = new Map<string, Map<string, Write>>();

  const lettersOf = (mine: Map<string, Write>) => [...mine.values()].reduce((sum, { text }) => sum + text.length, 0);

  function over(its: Write): void {
    clearTimeout(its.timer);
    if (!its.isOver && its.surfaceId !== undefined) ports.end(its.surfaceId);
    Object.assign(its, { isOver: true, text: '' });
  }

  function take(chatId: string, { itemId, at, add }: Extract<AgentEvent, { type: 'writing' }>): void {
    const mine = writes.get(chatId) ?? new Map<string, Write>();
    writes.set(chatId, mine);
    const its = mine.get(itemId) ?? { text: '', surfaceId: undefined, isOver: false, timer: undefined };
    mine.set(itemId, its);
    if (its.isOver) return;
    // A core that was away for a moment has lost the beginning, and half a text is none.
    if (add === null || at !== its.text.length || lettersOf(mine) + add.length > ports.mostLetters) return over(its);
    its.text += add;
    its.timer ??= setTimeout(() => {
      its.timer = undefined;
      its.surfaceId = ports.show({ chatId, itemId }, its.text, its.surfaceId);
    }, Math.max(ports.pauseOf(its.surfaceId), its.text.length / lettersPerMs));
  }

  return {
    heard(chatId: string, event: AgentEvent): void {
      if (event.type === 'writing') return take(chatId, event);
      const mine = writes.get(chatId);
      if (!mine) return;
      if (event.type === 'act' && event.state !== 'running') {
        const its = mine.get(event.itemId);
        if (its) over(its);
        mine.delete(event.itemId);
      } else if (event.type === 'turn-over') {
        for (const its of mine.values()) over(its);
        writes.delete(chatId);
      }
    },
    /** The whole of it has come as a call: gives back the surface under which it was seen. Calls of one answer come side by side, so its title tells which it is. */
    called(chatId: string, input: Record<string, unknown>): string | undefined {
      const open = [...(writes.get(chatId)?.values() ?? [])].filter((one) => !one.isOver);
      const titleOf = ({ text }: Write) => { const its = closeTail(text); return isFields(its) ? its.title : undefined; };
      const its = open.find((one) => titleOf(one) === input.title) ?? open[0];
      if (its) over(its);
      return its?.surfaceId;
    },
    close(): void {
      for (const mine of writes.values()) for (const { timer } of mine.values()) clearTimeout(timer);
      writes.clear();
    },
  };
}
