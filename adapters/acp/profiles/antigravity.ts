import path from 'node:path';

import { personsFiles } from '../../fence.ts';
import { readAntigravity } from '../limits.ts';
import { fieldsOf, type Profile } from '../profile.ts';
import { antigravityPlaces } from '../places/antigravity.ts';
import { antigravityApp } from './antigravity-app.ts';

/** Google Antigravity's `agy`. Starting `agy acp` can take a conversation over from another one that works on it, so it is started for chats only. */
export const antigravity: Profile = {
  id: 'antigravity',
  label: 'Antigravity',
  places: antigravityPlaces,
  commands: [['agy', 'acp']],
  home: 'https://antigravity.google',
  abilities: {
    steer: true, resume: true, branch: true, cutBack: false, images: true, changeInChat: true, fold: false, nativeGoal: false,
    permissions: ['ask', 'edits', 'auto', 'free', 'plan'], asks: ['permission', 'question', 'plan', 'form'], ownHelpers: 'always-on', skills: 'as-text', tools: 'mcp', fence: 'ours', signOut: 'agy logout',
    ...(process.platform !== 'win32' && { sharesTerminal: true as const }),
  },
  signIn: 'agy login',
  signedIn: { words: ['login', '--status'], read: (code) => (code === 0 ? true : code === 1 ? false : null) },
  limits: { read: readAntigravity },
  mayProbe: false,
  modelWords: ['models'],
  // It can begin in `auto`, so a mode is set every time. For `free` we say yes to each request ourselves: that can be taken back at once.
  modes: { ask: 'default', edits: 'accept-edits', auto: 'auto', free: 'default', plan: 'plan' },
  ownData: ({ home, environment }) => ({ write: [path.join(home, '.gemini')], closed: [path.join(home, '.gemini/config'), path.join(home, '.gemini/settings.json'), ...personsFiles(antigravityPlaces.person({ home, environment, project: null }))] }),
  steer: 'prompt',
  // It never says that a command went to the background, only by going on without its result.
  endsAnswer: ({ antigravity: its }) => fieldsOf(its).turnUsage !== undefined,
  openShared: async (...given) => (await import('../antigravity/terminal.ts')).openInTerminal(...given),
  // Its tools for a server are loaded on demand only, unless they are asked for here.
  sessionMeta: (servers) => ({ antigravity: { eagerMcpServers: servers } }),
  hands: false,
  outside: true,
  otherStore: antigravityApp,
  // Reads only: https://antigravity.google/docs/cli/conversations. A chat that is open in a window of its own must not be opened a second time.
  async openNow(ask) {
    const { code, said } = await ask(['--log-file', '/dev/null', 'conversations', 'list', '--limit', '0']);
    return code !== 0 ? null : new Set([...said.matchAll(/^([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}) .*? \d\d:\d\d +active /gm)].map(([, id]) => id!));
  },
  planFile: /\/antigravity(?:-cli)?\/brain\/[^/]+\/implementation_plan\.md$/,
  tools: { run_command: 'execute', write_file: 'edit', edit_file: 'edit' },
  widens: ['BypassSandbox'],
  // The model's own label, shown as its words.
  reason: 'toolSummary',
  tidy(text) {
    const lines = text.split('\n');
    let exitCode: number | undefined;
    while (lines.length) {
      const code = /^\s*Command exited with code (-?\d+)\s*$/.exec(lines[0]!);
      if (code) exitCode = Number(code[1]);
      else if (!/^\s*(?:Created At|Completed At):/.test(lines[0]!)) break;
      lines.shift();
    }
    return { text: lines.join('\n'), ...(exitCode !== undefined && { exitCode }) };
  },
};
