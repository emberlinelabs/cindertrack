// Goes one step up in a process of its own that ends itself with SIGKILL, in the middle of what is written or right after it.
import { changeOptions } from '../../chats/change.ts';
import { settingsOn } from '../../settings.ts';
import { openStore } from '../../store/open.ts';
import { bookOf, type Ports } from '../book.ts';
import { climbOn } from '../climb.ts';

const [file = '', goalId = '', cut = ''] = process.argv.slice(2);
const store = openStore(file);
const die = () => process.kill(process.pid, 'SIGKILL');
const ports = {
  store, settings: settingsOn(store.settings), language: () => 'en', now: Date.now, send() {},
  say: () => { if (cut === 'in it') die(); },
  change: (chatId: string, part: { effort: string; climbs: string[] }) => changeOptions(store, chatId, part, { changeInChat: true }, Date.now()),
} as unknown as Ports;
climbOn(ports, bookOf(ports), { left: () => 1 }).fact(goalId, { id: 'one', why: 'red' });
die();
