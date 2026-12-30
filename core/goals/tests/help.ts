import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';

import type { AgentEvent } from '../../../protocol/events.ts';
import { frugal } from '../../chats/tests/world.ts';
import { changeOptions } from '../../chats/change.ts';
import { fenceOf } from '../../fence.ts';
import type { Permission } from '../../../protocol/commands.ts';
import type { Preset } from '../../../protocol/services.ts';
import { settingsOn } from '../../settings.ts';
import { openStore } from '../../store/open.ts';
import type { Turn } from '../budget.ts';
import type { Scale } from '../../stats/scale.ts';
import { createGoals } from '../goals.ts';
import { Refused } from '../states.ts';

/** Goals over a real store and a real repository, with one maker, `maker`, that may do as it likes. */
export function world(t: TestContext, { git = true, adapter = 'claude', ownTurns = true, scale, language = 'en', presets }: { presets?: Preset[]; git?: boolean; adapter?: string; ownTurns?: boolean; scale?: Scale; language?: string } = {}) {
  const home = mkdtempSync(path.join(tmpdir(), 'goals-'));
  const folder = path.join(home, 'work');
  mkdirSync(folder);
  const write = (name: string, text: string) => writeFileSync(path.join(folder, name), text);
  write('a.txt', 'one\n');
  if (git) {
    for (const words of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-qm', 'first']])
      execFileSync('git', ['-C', folder, ...words]);
  }
  const store = openStore(path.join(home, 'store.db'));
  store.projects.add({ id: 'p', name: 'P', path: folder, missing: false });
  const addChat = (id: string, permission: Permission = 'free', parentChatId: string | null = null, its = adapter) =>
    store.chats.add({
      id, projectId: 'p', title: id, adapter: its, folder, createdAt: 0, parentChatId, model: 'claude-opus-5-6',
      options: { model: null, effort: null, permission, fast: false },
    });
  addChat('maker');

  const sent: { chatId: string; text: string }[] = [];
  const paused: string[] = [];
  const said: string[] = [];
  const turns: Turn[] = [];
  const clock = { now: 1_000_000 };
  const alarms = new Set<{ time: number; work: () => void }>();
  /** Time goes on, and what waited for it is done. */
  const passes = (ms: number) => {
    clock.now += ms;
    for (const one of [...alarms]) if (one.time <= clock.now && alarms.delete(one)) one.work();
  };
  /** Commands a rule of the person speaks of. */
  const refused: string[] = [];
  const askedFor: string[] = [];
  /** Chats in which the person has stopped messages. */
  const held: string[] = [];
  const settings = settingsOn(store.settings);
  settings.change('all', { ...frugal, delegation: { ...frugal.delegation, providers: [] } });
  const goals = createGoals({
    store,
    settings,
    fence: (chatId, place) => (store.chats.get(chatId)!.options.permission === 'fenced' ? fenceOf({ folder: place, moreFolders: [], home: path.join(home, 'nobody'), closed: [], dataFolder: path.join(home, 'data'), projectId: 'p', starts: () => [] }) : undefined),
    // Those a test makes up, or else those of the store.
    turns: ownTurns ? () => turns : store.turns,
    scale,
    send: (chatId, text) => void sent.push({ chatId, text }),
    mayGoOn(chatId) {
      if (held.includes(chatId)) throw new Refused('held', 'Messages wait there that the person has stopped.');
    },
    say: (chatId, level, text) => void said.push(`${chatId} ${level}: ${text}`),
    pause: (chatId, how) => void paused.push(`${chatId} ${how}`),
    environment: () => ({ PATH: process.env.PATH, SHELL: '/bin/sh' }),
    language: () => language,
    ...(presets && { presets: () => presets }),
    now: () => clock.now++,
    change: (chatId, part) => changeOptions(store, chatId, part, { changeInChat: true }, clock.now),
    at(time, work) {
      const one = { time, work };
      alarms.add(one);
      return () => void alarms.delete(one);
    },
    ruleOn: ({ options }, command) => {
      const how = refused.includes(command) ? 'refuse' : askedFor.includes(command) ? 'ask' : null;
      return how && options.permission !== 'free' ? { how, text: command, at: 0 } : null;
    },
  });
  t.after(async () => {
    await goals.close();
    store.close();
    rmSync(home, { recursive: true, force: true });
  });
  const open = () => goals.open({ chatId: 'maker', title: 'Faster list', wish: 'Make the list open faster' });
  const seqs = new Map<string, number>();
  /** An agent is seen to write this file. */
  const makes = (name: string, text: string, chatId = 'maker') => {
    write(name, text);
    const seq = (seqs.get(chatId) ?? 0) + 1;
    seqs.set(chatId, seq);
    store.beginRun(chatId, 'run');
    const event = { type: 'act', itemId: `act ${seq}`, act: { kind: 'change', files: [{ path: name, how: 'edit' }] }, state: 'ok' } as const;
    store.foldEvents(chatId, 0, [{ seq, at: clock.now, event: event as unknown as AgentEvent }]);
  };
  const row = (goalId: string) => store.goals.get(goalId)!;
  return { store, settings, goals, folder, write, makes, addChat, sent, paused, said, turns, clock, passes, refused, askedFor, held, open, row };
}
