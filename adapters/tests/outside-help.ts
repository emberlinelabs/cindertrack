import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';

import type { AgentEvent } from '../../protocol/events.ts';
import type { Adapter, OutsideChat, OutsideEvent } from '../contract.ts';

export function freshHome(t: TestContext): string {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'outside-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

export function writeLines(file: string, lines: object[], end = ''): string {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, lines.map((line) => `${JSON.stringify(line)}\n`).join('') + end);
  return file;
}

export async function all<T>(from: AsyncIterable<T>): Promise<T[]> {
  const found: T[] = [];
  for await (const one of from) found.push(one);
  return found;
}

export const listed = (adapter: Adapter, home: string, since = 0) => all(adapter.outsideChats!(since, { HOME: home }));

/** Reads a chat page by page from the end and puts the pages together. */
export async function paged(adapter: Adapter, chat: OutsideChat): Promise<OutsideEvent[][]> {
  const pages: OutsideEvent[][] = [];
  for (let before: number | null = null; before !== 0; ) {
    const { events, from }: { events: OutsideEvent[]; from: number } = await adapter.outsidePage!(chat, before);
    pages.unshift(events);
    before = from;
  }
  return pages;
}

/** What a person reads: words by who said them and their pictures by kind, acts by how they ended, turns by theirs. */
export const seen = (events: OutsideEvent[]) =>
  events.flatMap(({ event }): string[] => {
    if (event.type === 'words') return [`${event.who}: ${[event.full ?? event.add, ...(event.files ?? []).map(({ mime }) => `[${mime}]`)].filter(Boolean).join('\n')}`];
    if (event.type === 'act' && event.state !== 'running') return [`${event.act.kind} ${event.state}`];
    if (event.type === 'turn-over') return [event.how];
    return event.type === 'folded' || event.type === 'thought' ? [event.type] : [];
  });

export const ofType = <T extends AgentEvent['type']>(events: OutsideEvent[], type: T) =>
  events.flatMap(({ event }) => (event.type === type ? [event as Extract<AgentEvent, { type: T }>] : []));
