import { WebSocket } from 'ws';

import { asMessage, type Eye } from '../browser/frames.ts';
import { Refusal } from '../refusal.ts';
import type { SideLine } from '../ws.ts';
import { HandSchema, type PictureWords } from '../../protocol/browser.ts';
import type { Simulator } from './simulator.ts';
import { handsOnPhone } from './touch.ts';

/**
 * `/live/simulator?device=<id>`: pictures as on `/live/browser`, each answered with `{"type":"got"}`, and hands as there. Why one did
 * nothing is said once. When the pictures end, it says why and closes.
 */
export function simulatorLine(simulator: Simulator): SideLine {
  return (socket, query) => {
    let eye: Eye | null = null;
    let told = '';
    let shown: Pick<PictureWords, 'width' | 'height'> | null = null;
    const id = query.get('device') ?? '';
    const say = (text: string) => void (socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify({ type: 'said', text })));
    const end = (why: string) => {
      say(why);
      socket.close(1000, 'gone');
    };
    const hands = handsOnPhone({
      touch: (at, held) => simulator.touch(id, at, held),
      swipe: (from, to, seconds) => simulator.swipe(id, from, to, seconds),
      type: (text) => simulator.type(id, text),
      key: (name) => simulator.key(id, name),
    }, () => shown, (error) => {
      if (!(error instanceof Refusal)) console.error('The simulator could not be touched:', error);
      const text = error instanceof Refusal ? error.text : 'The simulator could not be touched.';
      if (told !== text) say(text);
      told = text;
    });
    simulator
      .look(id, (frame) => {
        shown = frame;
        socket.send(asMessage(frame));
      }, end)
      .then(
        (its) => {
          eye = its;
          if (socket.readyState !== WebSocket.OPEN) its.leave();
        },
        (error: unknown) => {
          if (!(error instanceof Refusal)) console.error('The simulator could not be looked at:', error);
          end(error instanceof Refusal ? error.text : 'The simulator could not be looked at.');
        },
      );
    socket.on('close', () => {
      hands.letGo();
      eye?.leave();
    });
    socket.on('message', (data) => {
      const word = wordIn(String(data));
      if (word?.type === 'got') return eye?.got();
      const hand = HandSchema.safeParse(word);
      if (hand.success) hands.do(hand.data);
    });
  };
}

function wordIn(text: string): { type?: unknown } | null {
  try {
    return JSON.parse(text) as { type?: unknown } | null;
  } catch {
    return null;
  }
}
