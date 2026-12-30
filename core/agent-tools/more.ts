import type { Browser } from '../browser/browser.ts';
import { browserTools, forHelper } from '../browser/tools.ts';
import type { ShowTo } from '../screen/tools.ts';
import type { Settings } from '../settings.ts';
import type { Simulator } from '../simulator/simulator.ts';
import { simulatorTools } from '../simulator/tools.ts';
import type { Ports } from './tools.ts';

/** The tools a chat has besides those of the goals: what was switched on when it began, for as long as it stays on. */
export function moreTools({ settings, browser, simulator, showTo }: { settings: Settings; browser: Browser; simulator: Simulator; showTo: ShowTo }): NonNullable<Ports['moreTools']> {
  const ofBrowser = browserTools(browser, showTo);
  const ofBrowserForHelpers = forHelper(ofBrowser);
  const ofSimulator = simulatorTools(simulator);
  return (chat) => {
    const [began, now] = [settings.moreOfChat(chat.id, chat.projectId), settings.moreOf(chat.projectId)];
    return [...(began.browser && now.browser ? (chat.parentChatId === null ? ofBrowser : ofBrowserForHelpers) : []), ...(began.simulator && now.simulator ? ofSimulator : [])];
  };
}
