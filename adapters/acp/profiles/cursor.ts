import type { Profile } from '../profile.ts';
import { cursorPlaces } from '../places/cursor.ts';

/** Not tried: the program was not at hand. Written from what its documents and reports say. */
export const cursor: Profile = {
  id: 'cursor',
  label: 'Cursor',
  places: cursorPlaces,
  untried: true,
  commands: [['cursor-agent', 'acp'], ['agent', 'acp']],
  home: 'https://cursor.com/cli',
  installBy: 'curl -fsSL https://cursor.com/install | bash',
  abilities: {
    steer: false, resume: true, branch: false, cutBack: false, images: true, changeInChat: true, fold: false, nativeGoal: false,
    // By report its mode `agent` changes files without asking, and asks for commands only. So `ask` is not promised.
    permissions: ['edits', 'free', 'read', 'plan'], asks: ['permission', 'plan'], ownHelpers: 'always-on', skills: 'as-text', tools: 'mcp', signOut: 'cursor-agent logout',
  },
  signIn: 'cursor-agent login',
  signedIn: { words: ['status'], read: (code, said) => (/not (?:logged|signed) in/i.test(said) ? false : code === 0 ? true : null) },
  mayProbe: true,
  authenticate: 'cursor_login',
  modes: { edits: 'agent', free: 'agent', read: 'ask', plan: 'plan' },
  hands: false,
  // Its documents name no way to list its chats, nor its files. It is asked for them where its answer to `initialize` says that it can.
  outside: true,
  widens: [],
  tailMs: 300,
};
