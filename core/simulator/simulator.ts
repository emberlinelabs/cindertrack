import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { DeviceLine } from '../../protocol/browser.ts';
import type { Attachment } from '../../protocol/events.ts';
import type { Browser } from '../browser/browser.ts';
import { createStage, type Eye, type Numbered } from '../browser/frames.ts';
import type { Asker } from '../browser/rules.ts';
import { Refusal } from '../refusal.ts';
import { runHere, type Run } from './simctl.ts';
import { axeHere, phoneKeys, swipeWords, touchWords, type AxeRun, type Points, type Share } from './touch.ts';

export interface Ports {
  /** Keeps a picture with the chat, as the browser does. */
  keep: Browser['keep'];
  /** The rules for addresses, which hold for an agent in here as well. */
  mayOpen: Browser['mayOpen'];
  run?: Run;
  axe?: AxeRun;
  /** `nobody`: who asks has no part in it. */
  platform?: NodeJS.Platform | 'nobody';
}

export type Simulator = ReturnType<typeof createSimulator>;

/** Said wherever somebody would touch the screen without it. */
export const noHands = 'Touching and typing in the simulator needs the program AXe, because Apple\'s simctl has no way to do so. Install it with: brew install cameroncooke/axe/axe';

const howToGet = 'Install Xcode from the App Store, open it once, and add an iOS simulator in its settings under Components.';
/** What a still screen waits before it is looked at again. */
const pause = 250;

/** The iOS simulators of this Mac, through `xcrun simctl` and nothing else. */
export function createSimulator({ keep, mayOpen, run = runHere, axe = axeHere, platform = process.platform }: Ports) {
  const stages = new Map<string, { stage: ReturnType<typeof createStage>; films: boolean; last: Buffer | null; gone: Set<(why: string) => void> }>();
  let isThere = false;
  /** Those that were started from in here and run since. */
  const ours = new Set<string>();
  /** Of these, the chat whose agent started it. */
  const agents = new Map<string, string>();

  async function simctl(words: string[], limit?: number): Promise<Buffer> {
    if (platform !== 'darwin') throw new Refusal(501, 'no-simulator', 'The iOS simulator runs only on a Mac with Xcode.');
    if (!isThere) {
      await run('xcrun', ['--find', 'simctl']).catch(() => {
        throw new Refusal(501, 'no-simulator', `There is no iOS simulator on this Mac. ${howToGet}`);
      });
      isThere = true;
    }
    return run('xcrun', ['simctl', ...words], limit).catch((error: Error) => {
      throw new Refusal(502, 'simulator', `The simulator says: ${error.message}`);
    });
  }

  async function devices(): Promise<DeviceLine[]> {
    const { devices: bySystem } = JSON.parse(String(await simctl(['list', '-j', 'devices', 'available']))) as { devices: Record<string, { udid: string; name: string; state: string }[]> };
    const states: Record<string, DeviceLine['state']> = { Booted: 'on', Shutdown: 'off' };
    const all = Object.entries(bySystem).flatMap(([runtime, some]) => {
      const [, major, rest] = runtime.match(/\.iOS-(\d+)-([\d-]+)$/) ?? [];
      const system = `iOS ${major}.${rest?.replaceAll('-', '.')}`;
      return major ? some.map(({ udid, name, state }) => ({ id: udid, name, system, state: states[state] ?? ('changing' as const), ours: ours.has(udid) })) : [];
    });
    for (const device of all) {
      if (device.state !== 'off') continue;
      agents.delete(device.id);
      if (ours.delete(device.id)) device.ours = false;
    }
    if (all.length === 0) throw new Refusal(501, 'no-simulator', `Xcode has no iOS simulator yet. ${howToGet}`);
    return all.sort((a, b) => b.system.localeCompare(a.system, 'en', { numeric: true }));
  }

  /** Only what the list names is ever handed to simctl, which knows words such as "all" and "booted". */
  async function deviceOf(id: string): Promise<DeviceLine> {
    const device = (await devices()).find((one) => one.id === id);
    if (!device) throw new Refusal(404, 'not-found', 'There is no such simulator.');
    return device;
  }
  async function running(id: string): Promise<DeviceLine> {
    const device = await deviceOf(id);
    if (device.state !== 'on') throw new Refusal(409, 'off', `${device.name} is off. Start it first.`);
    return device;
  }

  /** By way of a file: its help promises "-" for the output, and it writes a file of that name. */
  async function shoot(id: string): Promise<Buffer> {
    const folder = await mkdtemp(path.join(tmpdir(), 'cindertrack-simulator-'));
    try {
      const file = path.join(folder, 'screen.jpg');
      await simctl(['io', id, 'screenshot', '--type=jpeg', file]);
      return await readFile(file);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  // ---- Hands

  const scales = new Map<string, number>();
  let hasAxe = false;
  /** Whether there is a program for it. A no is asked again: it may be installed meanwhile. */
  const canTouch = async (): Promise<boolean> => (hasAxe ||= platform === 'darwin' && (await axe(['--version']).then(() => true, () => false)));

  /** So many dots of the picture are one point of the screen. */
  async function scaleOf(id: string): Promise<number> {
    const known = scales.get(id);
    if (known) return known;
    const { devices: bySystem } = JSON.parse(String(await simctl(['list', '-j', 'devices', 'available']))) as { devices: Record<string, { udid: string; deviceTypeIdentifier: string }[]> };
    const type = Object.values(bySystem).flat().find(({ udid }) => udid === id)?.deviceTypeIdentifier;
    const { devicetypes } = JSON.parse(String(await simctl(['list', '-j', 'devicetypes']))) as { devicetypes: { identifier: string; bundlePath: string }[] };
    const { bundlePath } = devicetypes.find(({ identifier }) => identifier === type) ?? { bundlePath: '' };
    const scale = Number(String(await run('plutil', ['-extract', 'capabilities.ArtworkTraits.ArtworkDeviceScaleFactor', 'raw', '-o', '-', path.join(bundlePath, 'Contents/Resources/capabilities.plist')])));
    if (!(scale >= 1)) throw new Refusal(502, 'simulator', 'It is not known how large the screen of this simulator is.');
    scales.set(id, scale);
    return scale;
  }

  // shortcut: places are those of the picture as it stands now; whether AXe turns them with a phone that lies on its side has not been tried.
  async function sizeNow(id: string): Promise<Points> {
    const { width, height } = sizeOf(stages.get(id)?.last ?? (await shoot(id)));
    const scale = await scaleOf(id);
    return { width: width / scale, height: height / scale };
  }

  async function hand(id: string, words: (size: Points) => string[], input?: string): Promise<void> {
    await running(id);
    if (!(await canTouch())) throw new Refusal(501, 'no-hands', noHands);
    await axe([...words(await sizeNow(id)), '--udid', id], input).catch((error: Error & { said?: string }) => {
      throw new Refusal(502, 'simulator', `The simulator says: ${(error.said || error.message).slice(0, 300)}`);
    });
  }
  const hands = {
    touch: (id: string, at: Share, held = 0) => hand(id, (size) => touchWords(size, at, held)),
    swipe: (id: string, from: Share, to: Share, seconds?: number) => hand(id, (size) => swipeWords(size, from, to, seconds)),
    /** By its input, for a list of processes shows the words of a command to everybody. */
    type: (id: string, text: string) => hand(id, () => ['type', '--stdin'], text),
    key: (id: string, name: string) => hand(id, () => ['key', phoneKeys[name] ?? '']),
  };

  /** One picture after the other: simctl films only into a file that is whole at the end. */
  async function film(id: string): Promise<void> {
    const its = stages.get(id);
    if (!its || its.films) return;
    its.films = true;
    try {
      while (its.stage.isWanted()) {
        const data = await shoot(id);
        if (its.last?.equals(data)) await new Promise((resolve) => setTimeout(resolve, pause));
        else its.stage.show({ data, ...sizeOf(data) });
        its.last = data;
      }
    } catch (error) {
      for (const tell of its.gone) tell(error instanceof Refusal ? error.text : 'The simulator gives no pictures any more.');
      if (!(error instanceof Refusal)) console.error('The simulator could not be looked at:', error);
      // Who looks again begins anew.
      if (stages.get(id) === its) stages.delete(id);
    }
    its.films = false;
  }

  async function launch(id: string, app: string): Promise<void> {
    if (!/^[a-z\d][a-z\d.-]*$/i.test(app)) throw new Refusal(400, 'not-understood', `${JSON.stringify(app)} is no app. Name it like com.example.app.`);
    await running(id);
    await simctl(['launch', '--terminate-running-process', id, app]);
  }

  return {
    keep,
    devices,
    canTouch,
    ...hands,
    /** Whether there could be one, told by where Xcode lies: nothing of the simulator is started for it, and `xcrun` would offer to install Xcode. */
    async couldBe(): Promise<boolean> {
      if (platform !== 'darwin') return false;
      const place = String(await run('xcode-select', ['-p']).catch(() => '')).trim();
      return place !== '' && existsSync(path.join(place, 'usr/bin/simctl'));
    },
    /** Comes back when the system in it has started. `chatId`: the agent of that chat does it, and not the person. */
    async boot(id: string, chatId?: string): Promise<void> {
      if ((await deviceOf(id)).state === 'off') {
        ours.add(id);
        if (chatId !== undefined) agents.set(id, chatId);
      }
      await simctl(['bootstatus', id, '-b'], 5 * 60_000);
    },
    /** After a restart of the core nobody knows it any more: then it counts as the person's. */
    isOfAgent: (id: string, chatId: string): boolean => agents.get(id) === chatId,
    async shutDown(id: string): Promise<void> {
      if ((await deviceOf(id)).state !== 'off') await simctl(['shutdown', id]);
    },
    /** Puts an `.app` folder there and starts it; answers with its name. */
    async install(id: string, folder: string): Promise<string> {
      if (!path.isAbsolute(folder) || !/\.app\/?$/.test(folder) || !existsSync(folder)) throw new Refusal(400, 'no-app', `${JSON.stringify(folder)} is no .app folder. Give the whole path of one that was built for the simulator.`);
      await running(id);
      await simctl(['install', id, folder], 5 * 60_000);
      const app = String(await run('plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', path.join(folder, 'Info.plist')])).trim();
      await launch(id, app);
      return app;
    },
    launch,
    /** A web address, or one that an app has for itself. Where a page then leads is not held in here, as it is in the browser. */
    async open(id: string, address: string, asker: Asker): Promise<string> {
      const ofAnApp = /^(?!https?:|file:|about:|blob:|data:|javascript:|view-source:)[a-z][a-z\d+.-]*:\/\//i.test(address);
      const verdict = ofAnApp ? { ok: true as const, url: address } : await mayOpen(address, asker);
      if (!verdict.ok) throw new Refusal(403, verdict.code, verdict.text);
      if (!ofAnApp && !/^https?:/.test(verdict.url)) throw new Refusal(403, 'kind', 'Files are not opened in the simulator.');
      await running(id);
      await simctl(['openurl', id, verdict.url]);
      return verdict.url;
    },
    async picture(id: string): Promise<Buffer> {
      await running(id);
      return shoot(id);
    },
    /** The same, kept with a chat for a message. */
    async pictureFor(chatId: string, id: string): Promise<Attachment> {
      const { name } = await running(id);
      return keep(chatId, { name: `${name}.jpg`, mime: 'image/jpeg', data: await shoot(id) });
    },
    /** Pictures for as long as somebody looks. `gone` hears when there are no more. */
    async look(id: string, take: (frame: Numbered) => void, gone: (why: string) => void): Promise<Eye> {
      await running(id);
      const its = stages.get(id) ?? { stage: createStage(), films: false, last: null, gone: new Set() };
      stages.set(id, its);
      its.gone.add(gone);
      const eye = its.stage.look(take);
      void film(id);
      return {
        got() {
          eye.got();
          void film(id);
        },
        leave() {
          eye.leave();
          its.gone.delete(gone);
          if (its.stage.size === 0 && stages.get(id) === its) stages.delete(id);
        },
      };
    },
  };
}

/** Width and height of a JPEG: they stand in the first block that begins the picture itself. */
export function sizeOf(jpeg: Buffer): { width: number; height: number } {
  for (let at = 2; at + 9 < jpeg.length && jpeg[at] === 0xff; at += 2 + jpeg.readUInt16BE(at + 2)) {
    const kind = jpeg[at + 1]!;
    // C4, C8 and CC lie among them and are something else.
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) return { width: jpeg.readUInt16BE(at + 7), height: jpeg.readUInt16BE(at + 5) };
  }
  throw new Error('This is no JPEG.');
}
