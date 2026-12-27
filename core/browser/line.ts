import { WebSocket } from 'ws';

import { FromScreenSchema, type ToScreen } from '../../protocol/browser.ts';
import type { SideLine } from '../ws.ts';
import type { Browser, Window } from './browser.ts';
import { asMessage, type Eye } from './frames.ts';
import { handsOn } from './hands.ts';

/** One screen that looks at the windows of one chat. */
export function browserLine(browser: Browser): SideLine {
  return (socket, query) => {
    const chatId = query.get('chat') ?? '';
    let at: { window: Window; eye: Eye; hands: ReturnType<typeof handsOn> } | null = null;
    const send = (message: ToScreen) => void (socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message)));

    let asked = false;
    let telling = false;
    /** Asked for many times while a page loads; told as it is at the end. */
    async function tellWindows(): Promise<void> {
      asked = true;
      if (telling) return;
      telling = true;
      while (asked) {
        asked = false;
        send({ type: 'windows', windows: await browser.lines(chatId), downloads: browser.downloads(chatId), refused: browser.refused(chatId) });
      }
      telling = false;
    }

    function look(id: number | null): void {
      at?.hands.letGo();
      at?.eye.leave();
      at = null;
      // It may have been closed on another screen; the list, which is on its way, says so.
      if (id === null || !browser.has(chatId, id)) return;
      const window = browser.windowOf(chatId, id);
      browser.used(window);
      const eye = window.cast.look((frame) => socket.send(asMessage({ ...frame, window: id })));
      at = { window, eye, hands: handsOn(window.page, window.cdp, (list) => at?.window === window && send({ type: 'chooses', list })) };
    }

    let pointed: { x: number; y: number } | null = null;
    let pointing = false;
    async function point(x: number, y: number): Promise<void> {
      pointed = { x, y };
      if (pointing) return;
      pointing = true;
      while (pointed && at) {
        const place: { x: number; y: number } = pointed;
        pointed = null;
        const thing = await browser.under(at.window, place.x, place.y).catch(() => null);
        send({ type: 'under', thing: thing && { role: thing.role, name: thing.name, place: thing.place } });
      }
      pointing = false;
    }

    const off = browser.on(chatId, (told) => (told.type === 'said' ? send(told) : void tellWindows()));
    void tellWindows();

    socket.on('close', () => {
      off();
      look(null);
    });
    socket.on('message', (data) => {
      const frame = FromScreenSchema.safeParse(parse(String(data))).data;
      if (!frame) return;
      if (frame.type === 'look') return look(frame.window);
      if (!at) return;
      if (frame.type === 'got') return at.eye.got();
      browser.used(at.window);
      if (frame.type === 'point') return void point(frame.x, frame.y);
      if (frame.type === 'size') {
        const { type: _, ...size } = frame;
        return void browser.resize(at.window, size).catch(() => {});
      }
      // While the agent works in it, two hands would undo what each other does.
      if (browser.mayTouch(at.window)) at.hands.do(frame);
    });
  };
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
