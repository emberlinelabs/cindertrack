import { z } from 'zod';

import { tool, type Answer, type Tool } from '../agent-tools/tools.ts';
import { Refusal } from '../refusal.ts';
import type { Simulator } from './simulator.ts';

const field = z.string().min(1).max(4096);
const share = z.number().min(0).max(1);

/** To be made once for all chats. The tools of an agent over the iOS simulator. */
export function simulatorTools(simulator: Simulator): Tool[] {
  /** The one that was named, else one that runs, else the first of the newest system. It is started if it has to be. */
  async function ready(chatId: string, name?: string) {
    const all = await simulator.devices();
    const device = name ? all.find((one) => one.name.toLowerCase() === name.toLowerCase() || one.id === name) : (all.find(({ state }) => state === 'on') ?? all[0]!);
    if (!device) throw new Refusal(404, 'not-found', `There is no simulator ${JSON.stringify(name)}. There are: ${[...new Set(all.map((one) => one.name))].join(', ')}.`);
    if (device.state !== 'on') await simulator.boot(device.id, chatId);
    return device;
  }
  async function running(name?: string) {
    const device = (await simulator.devices()).find((one) => one.state === 'on' && (!name || one.name.toLowerCase() === name.toLowerCase() || one.id === name));
    if (!device) throw new Refusal(409, 'off', 'No such simulator runs. Start it with phone_open.');
    return device;
  }
  const orSay = (work: Promise<Answer>) =>
    work.catch((error: unknown): Answer => {
      if (error instanceof Refusal) return { ok: false, text: error.text };
      throw error;
    });

  return [
    tool({
      name: 'phone_open',
      says: 'Open an app or an address in the iOS simulator, which is started if none runs.',
      shape: z.object({
        app: field.optional().describe('Path of a built .app, or com.example.app'),
        address: field.optional().describe('Of a page, or a link into an app'),
        device: field.optional().describe('Such as "iPhone 17"'),
      }),
      run: ({ chat, input: { app, address, device: name } }) =>
        orSay(
          (async () => {
            if (!app && !address) return { ok: false, text: 'Nothing was done. Give an app or an address.' };
            const device = await ready(chat.id, name);
            if (app) await (app.includes('/') ? simulator.install(device.id, app) : simulator.launch(device.id, app));
            if (address) await simulator.open(device.id, address, { who: 'agent', projectId: chat.projectId });
            return { ok: true, text: `Opened on ${device.name}, ${device.system}. See it with phone_look.` };
          })(),
        ),
    }),
    tool({
      name: 'phone_look',
      says: 'A picture of the simulator\'s screen.',
      shape: z.object({ device: field.optional() }),
      run: ({ chat, input: { device: name } }) =>
        orSay(
          (async () => {
            const device = await running(name);
            const data = await simulator.picture(device.id);
            const { path } = await simulator.keep(chat.id, { name: `${device.name}.jpg`, mime: 'image/jpeg', data });
            return { ok: true, text: `${device.name}: ${path}`, picture: { mime: 'image/jpeg', data } };
          })(),
        ),
    }),
    tool({
      name: 'phone_touch',
      says: 'Touch the simulator\'s screen, or swipe over it. Places are shares of its width and height, 0 to 1 from the upper left.',
      shape: z.object({ x: share, y: share, toX: share.optional().describe('Swipe to here'), toY: share.optional(), device: field.optional() }),
      run: ({ input: { x, y, toX, toY, device: name } }) =>
        orSay(
          (async () => {
            const device = await running(name);
            const isSwipe = toX !== undefined || toY !== undefined;
            await (isSwipe ? simulator.swipe(device.id, { x, y }, { x: toX ?? x, y: toY ?? y }) : simulator.touch(device.id, { x, y }));
            return { ok: true, text: `${isSwipe ? 'Swiped' : 'Touched'}. See it with phone_look.` };
          })(),
        ),
    }),
    tool({
      name: 'phone_type',
      says: 'Type into the field of the simulator that has the focus.',
      shape: z.object({ text: z.string().max(10_000), enter: z.boolean().optional().describe('Then press Return'), device: field.optional() }),
      run: ({ input: { text, enter, device: name } }) =>
        orSay(
          (async () => {
            const device = await running(name);
            if (text) await simulator.type(device.id, text);
            if (enter) await simulator.key(device.id, 'Enter');
            return { ok: true, text: 'Typed. See it with phone_look.' };
          })(),
        ),
    }),
    tool({
      name: 'phone_devices',
      says: 'The simulators there are, or shut one down that you started.',
      shape: z.object({ off: field.optional().describe('Its name') }),
      run: ({ chat, input: { off } }) =>
        orSay(
          (async () => {
            if (off) {
              const device = await running(off);
              if (!simulator.isOfAgent(device.id, chat.id)) return { ok: false, text: `Nothing was done. You did not start ${device.name}, so it stays on.` };
              await simulator.shutDown(device.id);
            }
            return { ok: true, text: (await simulator.devices()).map(({ id, name, system, state }) => `${name}, ${system}: ${state === 'on' ? `on${simulator.isOfAgent(id, chat.id) ? ', started by you' : ''}` : state}`).join('\n') };
          })(),
        ),
    }),
  ];
}
