import path from 'node:path';

import type { Closed } from '../../../protocol/commands.ts';
import { realPlace } from '../../guarded.ts';
import { copilotPlaces } from '../places/copilot.ts';
import { fieldsOf, type Profile } from '../profile.ts';
import { its, mended, newsOf, wanted } from './copilot-news.ts';
import { copilotAccount, copilotModels, label, readCopilot, signIn } from './copilot-server.ts';
import { credit } from './copilot-usage.ts';

const mode = (name: string) => `https://agentclientprotocol.com/protocol/session-modes#${name}`;

/** In a rule a bracket ends it or is a pattern, and a comma parts two: each such letter stands there as "any one letter". */
const inRule = (place: string) => place.replace(/[^\p{L}\p{M}\p{N}\\/:._ ~@+=-]/gu, '?');
/** With "a/b/c" also "a" and "a/b": a search through a folder is held to the rule of that folder alone. */
const waysTo = (secret: string) => secret.split('/').map((_, at, all) => all.slice(0, at + 1).join('/'));
/**
 * It reads without a question what lies in the project or in the system's folder for temporary files, so our own data is closed to it by rules, which count more than any
 * leave. Of a place they look at where its links lead. They do not hold for commands, about which it asks us (`open.ts`, `holdsOurs`).
 * shortcut: a search through a folder above our data is not refused, as with the others (`closed.ts`); once Copilot holds its search to these rules, nothing is to do.
 */
const closedTo = (closed: readonly Closed[]): string[] =>
  closed.flatMap(({ folder, secrets }) => {
    const real = inRule(realPlace(folder) ?? folder);
    return [real, ...new Set(secrets.flatMap(waysTo).map((one) => path.join(real, one)))];
  }).flatMap((place) => [`read(${place})`, `write(${place})`]);

/** GitHub Copilot's `copilot`, run with 1.0.129 on 2027-01-01, with Copilot Free and with a model on this computer. */
export const copilot: Profile = {
  id: 'copilot',
  label,
  places: copilotPlaces,
  commands: [['copilot', '--acp', '--stdio', '--no-auto-update']],
  home: 'https://docs.github.com/en/copilot/how-tos/copilot-cli',
  installBy: 'npm install -g @github/copilot',
  oldest: '1.0.129',
  abilities: {
    steer: true, resume: true, branch: false, cutBack: false, images: true, changeInChat: true, fold: true, nativeGoal: false,
    permissions: ['ask', 'edits', 'auto', 'free', 'plan'], asks: ['permission', 'question', 'plan', 'form'], ownHelpers: 'always-on', skills: 'as-text', tools: 'mcp',
    // Only by `/logout` in its own program.
    signOut: false,
  },
  signIn,
  signInAway: `${signIn} --device-code`,
  signedIn: { ask: copilotAccount },
  // Of an account of an enterprise without a budget for each person it says only that there is no limit.
  limits: { read: readCopilot, credit },
  // A session nobody writes in leaves a folder in its home, and over ACP none can be deleted.
  mayProbe: false,
  models: copilotModels,
  // For `free` we say yes to each request ourselves: that can be taken back at once. Its own "Autopilot" allows everything, and goes on by itself.
  modes: { ask: mode('agent'), edits: mode('agent'), auto: mode('agent'), free: mode('agent'), plan: mode('plan') },
  // "Assisted": a model of Copilot agrees to what it finds safe, and the person is asked about the rest.
  leaves: { otherwise: 'off', auto: 'auto' },
  start: ({ start }) => ({ words: closedTo(start.closed ?? []).flatMap((rule) => ['--deny-tool', rule]) }),
  // Without `interactive` it takes whoever speaks with it for a script.
  capabilities: { _meta: { [its]: { interactive: true, events: wanted } } },
  tellsEachUse: true,
  childNote: (method, params) => (method === `${its}/sessionEvent` ? newsOf(params) : []),
  childOf(meta) {
    const { agentId } = fieldsOf(meta[its]);
    return typeof agentId === 'string' ? agentId : null;
  },
  // What a command names outside the project it asks about in one question. A single place with a comma in it is then asked about once too often.
  manyPlaces({ kind, rawInput }) {
    const { path: places } = fieldsOf(rawInput);
    return kind === 'read' && typeof places === 'string' && places.includes(', ') ? [places, ...places.split(', ')] : null;
  },
  background(call) {
    const id = /^Agent started in background with agent_id: ([\w-]+)/.exec(call.text)?.[1];
    return id ? { id, kind: 'helper' } : null;
  },
  // It gives a call up after 180 seconds.
  longestCall: 170_000,
  steer: 'request',
  fold: '/compact',
  heard: mended,
  tools: { task: 'think' },
  tidy(text) {
    const end = /\n?<shellId: \S+ completed with exit code (-?\d+)>\s*$/.exec(text);
    return end ? { text: text.slice(0, end.index), exitCode: Number(end[1]) } : { text };
  },
  planFile: /\/session-state\/[^/]+\/plan\.md$/,
  // What begins another session, or gives leave here without a word.
  notPassed: /^\s*\/(?:allow-all|yolo|permissions|autopilot|goal|new|clear|resume|login|logout|exit|quit)(?=\s|$)/i,
  hands: false,
  outside: true,
  widens: [],
};
