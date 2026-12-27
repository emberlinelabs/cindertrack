import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';

import type { Outgoing, Permission } from '../../../protocol/commands.ts';
import { ServerFrameSchema, type ServerFrame } from '../../../protocol/wire.ts';
import type { SurfaceAction } from '../../chats/act.ts';
import { filesIn } from '../../chats/files.ts';
import { judgeOn } from '../../permissions/judge.ts';
import { openStore } from '../../store/open.ts';
import { createSurfaces, type Surfaces, type Viewer } from '../surfaces.ts';

export type SurfaceFrame = Extract<ServerFrame, { type: 'surface' }>;

/** Surfaces over a real store and a real folder, with chats that only write down what they are sent. */
export function world(t: TestContext) {
  const home = mkdtempSync(path.join(tmpdir(), 'surfaces-'));
  const folder = path.join(home, 'project');
  mkdirSync(folder);
  const file = path.join(home, 'store.db');
  let store = openStore(file);
  store.projects.add({ id: 'p', name: 'P', path: folder, missing: false });
  store.projects.add({ id: 'q', name: 'Q', path: home, missing: false });

  const sent: { chatId: string; message: Outgoing }[] = [];
  const steered: typeof sent = [];
  const begun: string[] = [];
  /** Chats that hear a message in the middle of a turn. */
  const steers = new Set<string>();
  const clock = { now: () => Date.now() };
  /** Folders the owner took back from whoever this is. */
  const shut = new Set<string>();

  const make = () =>
    createSurfaces({
      store,
      goals: { lines: () => [] },
      chats: {
        canSteer: async (chatId) => steers.has(chatId),
        steer: (chatId, message) => void steered.push({ chatId, message }),
        send: (chatId, message) => void sent.push({ chatId, message }),
        beginGoal: async (surface, wish) => void begun.push(`${surface.projectId} ${wish}`),
      },
      files: filesIn(path.join(home, 'files')),
      environment: () => ({ PATH: process.env.PATH, SHELL: '/bin/sh' }),
      language: () => 'en',
      now: clock.now,
      mayOpen: (folder) => !shut.has(folder),
      ruleOn: (...given) => judgeOn({ store, home }).ruleOn(...given),
    });
  let surfaces: Surfaces = make();
  t.after(async () => {
    await surfaces.close();
    store.close();
    rmSync(home, { recursive: true, force: true });
  });

  const all = {
    home, folder, sent, steered, begun, steers, shut,
    get store() {
      return store;
    },
    get surfaces() {
      return surfaces;
    },
    write(name: string, text: string | Buffer): void {
      mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
      writeFileSync(path.join(folder, name), text);
    },
    addChat: (id: string, more: { adapter?: string; permission?: Permission; parentChatId?: string } = {}) =>
      store.chats.add({
        id, projectId: 'p', title: `Chat ${id}`, adapter: more.adapter ?? 'one', folder, createdAt: 0, parentChatId: more.parentChatId ?? null,
        options: { model: null, effort: null, permission: more.permission ?? 'free', fast: false },
      }),
    /** Throws what the desk would tell the agent. */
    async put(input: Record<string, unknown>, chatId = 'a'): Promise<{ id: string; version: number; text: string }> {
      const { text } = await surfaces.put(chatId, null, input);
      const { surface, version } = JSON.parse(text.split('\n')[0]!);
      return { id: surface, version, text };
    },
    set: async (surface: string, set: Record<string, unknown>, chatId = 'a') => (await surfaces.change(chatId, { surface, set })).text,
    act: (action: SurfaceAction) => surfaces.act(action),
    agree: (surfaceId: string, bindingId: string, command: string, every?: number) => surfaces.act({ type: 'surface-agree', surfaceId, bindingId, command, every, agreed: true }),
    line: (id: string) => store.surfaces.get(id)!,
    look: (id: string, visible = true) => new Screen(surfaces, id, visible),
    /** The core goes down and comes up again; `killed`: without a word. */
    async restart({ killed = false } = {}): Promise<void> {
      if (!killed) await surfaces.close();
      else mute(surfaces);
      store.close();
      store = openStore(file);
      surfaces = make();
      surfaces.begin();
    },
  };
  all.addChat('a');
  return all;
}

/** What is left of a core that was killed must not write any more: only its timers are ended. */
function mute(surfaces: Surfaces): void {
  void surfaces.close().catch(() => {});
}

/** A screen that shows one surface and keeps what it is told, as the web app has to. */
export class Screen implements Viewer {
  device = { id: 'd' };
  screen: { visible: boolean };
  frames: SurfaceFrame[] = [];
  data: any = {};
  frame: Partial<SurfaceFrame> = {};
  surfaces: Surfaces;
  id: string;

  constructor(surfaces: Surfaces, id: string, visible = true) {
    this.surfaces = surfaces;
    this.id = id;
    this.screen = { visible };
    surfaces.watch(this, id, true);
  }

  send(text: string): void {
    const frame = ServerFrameSchema.parse(JSON.parse(text)) as SurfaceFrame;
    this.frames.push(frame);
    if (frame.whole) this.data = {};
    this.frame = { ...this.frame, ...frame };
    for (const [path, value] of Object.entries(frame.set ?? {})) {
      const parts = path.slice(1).split('/').map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
      const last = parts.pop()!;
      let at = this.data;
      for (const part of parts) at = at[part] ??= {};
      if (value === null) delete at[last];
      else at[last] = value;
    }
  }

  binding = (id: string) => this.frame.bindings?.find((one) => one.id === id);
  away = () => this.surfaces.leave(this);
}
