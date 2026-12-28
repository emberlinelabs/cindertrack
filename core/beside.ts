import { moreTools } from './agent-tools/more.ts';
import type { ShowTo } from './screen/tools.ts';
import { createBrowser } from './browser/browser.ts';
import { browserLine } from './browser/line.ts';
import { browserRoutes } from './browser/routes.ts';
import type { Files } from './chats/files.ts';
import type { More } from './door.ts';
import type { Grounds } from './files/grounds.ts';
import type { Settings } from './settings.ts';
import { simulatorLine } from './simulator/line.ts';
import { simulatorRoutes } from './simulator/routes.ts';
import { createSimulator } from './simulator/simulator.ts';
import type { Store } from './store/open.ts';

/** The browser and the simulator: other screens beside the chats. Nothing is started for them, not even Playwright loaded, before somebody opens something. */
export function besideChats({ showTo, store, settings, files, home, grounds, isGuest, port }: { showTo: ShowTo; store: Store; settings: Settings; files: Files; home: string; grounds: Grounds; isGuest: boolean; port: number }) {
  const browser = createBrowser({ store, home, mayOpen: grounds.has, corePorts: () => [port], keep: async (chatId, { data, ...its }) => files.keep(chatId, its, data) });
  // There is one set of simulators for the whole account of the computer, on the owner's screen: a guest has none.
  const simulator = createSimulator({ keep: browser.keep, mayOpen: browser.mayOpen, ...(isGuest && { platform: 'nobody' }) });
  // Whoever puts a chat away need not know of its windows.
  const deaf = store.onChange(({ chats }) => {
    if (!browser.isRunning) return;
    for (const id of chats) {
      if (store.chats.get(id)?.archivedAt === null) continue;
      browser.leaveChat(id).catch((error) => console.error(`The windows of chat ${id} could not be closed:`, error));
    }
  });
  const door: Required<Omit<More, 'toPerson' | 'programs' | 'git'>> = {
    routes: [...browserRoutes({ browser, store }), ...simulatorRoutes({ simulator })],
    lines: { '/live/browser': browserLine(browser), '/live/simulator': simulatorLine(simulator) },
  };
  return {
    door,
    isBrowserRunning: () => browser.isRunning,
    tools: moreTools({ settings, browser, simulator, showTo }),
    /** Before the core ends: cookies are kept, and Chrome goes. */
    async end(): Promise<void> {
      deaf();
      await browser.end();
    },
  };
}
