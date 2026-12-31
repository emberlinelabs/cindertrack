import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { personsFiles } from '../../fence.ts';
import { readAntigravity } from '../limits.ts';
import { fieldsOf, type Profile } from '../profile.ts';
import { furnish } from '../antigravity/launch.ts';
import { antigravityPlaces } from '../places/antigravity.ts';
import { antigravityApp } from './antigravity-app.ts';

/**
 * Without hands (`StartInput.handsOff`) a chat begins as an agent of ours that has these of the program's own tools and no other (https://antigravity.google/docs/subagents). The
 * tools of servers come beside them, so a hook lets only ours through. One that fails would let the call pass: whatever goes wrong in it is a no.
 */
const withoutHands = ['ask_question', 'search_web', 'update_steps'];
const agentOfOurs = `---
name: cindertrack-far
description: Works on another computer
mainAgent: true
tools:
${withoutHands.map((name) => `  - ${name}\n`).join('')}---
You are a coding agent.
`;
const onlyThese = (names: string[]) => `const no = JSON.stringify({ decision: 'deny', reason: 'The project lies on another computer. Use the remote tools.' });
const end = (said) => process.stdout.write(said, () => process.exit(0));
process.on('uncaughtException', () => end(no));
let given = '';
for await (const part of process.stdin.setEncoding('utf8')) given += part;
end(${JSON.stringify(names)}.includes(JSON.parse(given).toolCall.name) ? '{}' : no);
`;
const quoted = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;

/** Google Antigravity's `agy`. Starting `agy acp` can take a conversation over from another one that works on it, so it is started for chats only. */
export const antigravity: Profile = {
  id: 'antigravity',
  label: 'Antigravity',
  places: antigravityPlaces,
  commands: [['agy', 'acp']],
  home: 'https://antigravity.google',
  installBy: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
  abilities: {
    steer: true, resume: true, branch: true, cutBack: false, images: true, changeInChat: true, fold: true, nativeGoal: false, handsOff: true,
    permissions: ['ask', 'edits', 'auto', 'free', 'plan'], asks: ['permission', 'question', 'plan', 'form'], ownHelpers: 'always-on', skills: 'as-text', tools: 'mcp', fence: 'ours', signOut: 'agy logout',
    ...(process.platform !== 'win32' && { sharesTerminal: true as const, accounts: true as const }),
  },
  signIn: 'agy login',
  signInAway: 'agy login --no-browser',
  signedIn: { words: ['login', '--status'], read: (code) => (code === 0 ? true : code === 1 ? false : null), who: (said) => /^Signed in as (\S+@\S+)/m.exec(said)?.[1] ?? null },
  limits: { read: readAntigravity },
  mayProbe: false,
  modelWords: ['models'],
  // It can begin in `auto`, so a mode is set every time. For `free` we say yes to each request ourselves: that can be taken back at once.
  modes: { ask: 'default', edits: 'accept-edits', auto: 'auto', free: 'default', plan: 'plan' },
  ownData: ({ home, environment }) => ({ write: [path.join(home, '.gemini')], closed: [path.join(home, '.gemini/config'), path.join(home, '.gemini/settings.json'), ...personsFiles(antigravityPlaces.person({ home, environment, project: null }))] }),
  start({ start, write }) {
    if (!start.handsOff) return {};
    const script = write('only-these.mjs', onlyThese([...withoutHands, ...(start.tools?.names ?? []).map((name) => `mcp_cindertrack_${name}`)]));
    const folder = path.dirname(script);
    furnish(folder, { cindertrack: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: `${quoted(process.execPath)} ${quoted(script)}`, timeout: 60 }] }] } }, null);
    mkdirSync(path.join(folder, '.agents/agents'));
    writeFileSync(path.join(folder, '.agents/agents/cindertrack-far.md'), agentOfOurs);
    return { words: ['--add-dir', folder, '--agent', 'cindertrack-far'] };
  },
  steer: 'prompt',
  // Tried with 1.6.6. With words behind it, or in a session without a message, it answers them too.
  fold: '/compact',
  foldsSilently: true,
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
