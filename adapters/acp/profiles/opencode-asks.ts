import type { RequestPermissionRequest, RequestPermissionResponse } from '@agentclientprotocol/sdk';

import type { StartInput } from '../../../protocol/commands.ts';
import { hasOurName } from '../../brings.ts';
import { wantsClosed } from '../../closed.ts';
import type { Beside } from '../../contract.ts';
import { openAsking, type Chat } from '../asking.ts';
import { fieldsOf, type Fields, type Profile } from '../profile.ts';
import { answerOf, requestOf, type Called } from './opencode-news.ts';
import { diffsIn, kinds } from './opencode-past.ts';
import type { OpenCodeServer } from './opencode-server.ts';

/** The questions of an OpenCode with two clients: each stands on both sides, and whoever answers first has answered. */

/** Its program takes Enter for a yes as soon as a question stands there: what is pressed before a person can have seen it was meant for their line. */
const seenAfterMs = 700;
/** So long it may take to draw that the question is gone. */
const drawnAfterMs = 200;

/** Under which name a call stands in the chat. */
type KeyOf = (id: unknown) => string;

export function openAsks(profile: Profile, start: StartInput, { home, environment }: { home: string; environment: NodeJS.ProcessEnv }, beside: Beside, { server, calls, say, ...chat }: Pick<Chat, 'hear' | 'tell' | 'course' | 'permission' | 'isStopped'> & {
  server(): OpenCodeServer;
  calls: ReadonlyMap<string, Called>;
  say(key: string, level: 'info' | 'warning', text: string): void;
}) {
  /** What stands in the terminal to be answered, by its id there. */
  const open = new Map<string, { session: string; key: string }>();
  /** The person's words with a no. */
  let noted: string | undefined;

  let isHeld = false;
  let timer: NodeJS.Timeout | undefined;
  let holding = Promise.resolve();
  const hold = (how: 'back' | 'aside' | 'go') => (holding = holding.then(() => beside.hold(how)).catch(() => {}));
  const guard = () => {
    clearTimeout(timer);
    if (chat.isStopped() || (!open.size && !isHeld)) return;
    if (open.size) {
      isHeld = true;
      void hold('back');
      timer = setTimeout(() => void hold('aside'), seenAfterMs);
    } else timer = setTimeout(() => { isHeld = false; void hold('go'); }, drawnAfterMs);
  };

  const { closed = [], folder } = start;
  const asking = openAsking(profile, [folder, ...start.moreFolders], start.skills.map((skill) => skill.folder), start.agreed ?? [], (act) => wantsClosed(closed, act, { folder, home, permission: chat.permission() }), {
    ...chat, granted: () => [], isOurTurn: () => true, note: (text) => (noted = text), changed: guard,
  }, hasOurName(profile.places!, folder, { home, environment }) ? [] : start.tools?.names);

  /** It does not stand there any more, whoever has answered. Null: it was none that is known. */
  const settled = (id: unknown) => {
    const ask = open.get(String(id));
    if (!ask) return null;
    open.delete(String(id));
    asking.withdraw(ask.key);
    guard();
    return ask;
  };
  /** False: somebody else was faster. */
  const reply = (id: string, answering: Promise<unknown>) => answering.then(() => true, () => (settled(id), false));

  return {
    async permission(data: Fields, keyOf: KeyOf, meta: object) {
      const [id, session] = [String(data.id), String(data.sessionID)];
      const key = keyOf(fieldsOf(data.source).id ?? id);
      const known = calls.get(key);
      const name = known?.name ?? String(data.action);
      open.set(id, { session, key });
      const { outcome } = await asking.permission({
        sessionId: session, options: [{ optionId: 'once', kind: 'allow_once', name: 'Allow once' }, { optionId: 'reject', kind: 'reject_once', name: 'Reject' }],
        toolCall: { toolCallId: key, name, title: name, kind: kinds[name] ?? 'other', rawInput: known?.input ?? { action: data.action, resources: data.resources }, content: diffsIn(data.metadata, folder), ...meta },
      } as RequestPermissionRequest) as RequestPermissionResponse;
      const message = noted;
      noted = undefined;
      // It was answered over there, or its turn was stopped.
      if (outcome.outcome !== 'selected') return;
      await reply(id, server().call('POST', `/api/session/${session}/permission/${id}/reply`, { decision: outcome.optionId, ...(message && { message }) }));
    },
    async form(form: Fields, keyOf: KeyOf) {
      const [id, session] = [String(form.id), String(form.sessionID)];
      open.set(id, { session, key: id });
      const request = requestOf(form);
      if (!request) {
        guard();
        return say(`form ${id}`, 'info', 'The agent asks something that only its own program can show. Answer it in the terminal.');
      }
      const answer = fieldsOf(await asking.question({ ...request, toolCallId: keyOf(fieldsOf(fieldsOf(form.metadata).tool).id) }));
      if (answer.action === 'cancel') return;
      const at = `/api/session/${session}/form/${id}`;
      if (answer.action === 'accept' && await reply(id, server().call('POST', `${at}/reply`, { answer: answerOf(form, fieldsOf(answer.content)) }))) return;
      await server().call('DELETE', at).catch(() => {});
    },
    /** `isNo`: that was the answer. */
    settled(id: unknown, isNo = false) {
      const ask = settled(id);
      // Said here it is known already, with the words that stood beside it.
      if (ask && isNo && !chat.course().calls.get(ask.key)?.refused) chat.hear({ type: 'refused', callId: ask.key });
    },
    /** Its work has ended, and nobody can answer any more. */
    settleAll(session: string) { for (const [id, ask] of open) if (ask.session === session) settled(id); },
    answer: asking.answer,
    forget: asking.forget,
    close() {
      clearTimeout(timer);
      open.clear();
      asking.withdraw();
      clearTimeout(timer);
    },
  };
}
