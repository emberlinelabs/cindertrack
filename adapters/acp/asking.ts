import path from 'node:path';

import { RequestError, type CreateElicitationRequest, type RequestPermissionRequest } from '@agentclientprotocol/sdk';

import type { Permission } from '../../protocol/commands.ts';
import type { Act, AgentEvent, Answer } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import { placesIn } from '../closed.ts';
import { isGuarded, realPlace } from '../guarded.ts';
import { isWithin, permissionOf, questionOf, type Question } from './asks.ts';
import type { Course, Happening } from './events.ts';
import { fieldsOf, trouble, type Fields, type Profile } from './profile.ts';

/** The questions that are open in a chat: each is answered or withdrawn once, and the agent hears of it either way. */
/** Of `fenced` the system holds what may be done. */
const asksNothing = (permission: Permission) => permission === 'free' || permission === 'fenced';

export interface Asking {
  permission(request: RequestPermissionRequest): Promise<unknown>;
  question(params: Fields): Promise<unknown>;
  /**
   * For what the agent wants us to do with our own hands. What the person has just allowed as a call is not asked again. `guarded`: no mode for
   * edits allows it (`../guarded.ts`). `env`: variables the command gets besides; no question about the call has shown them.
   */
  may(act: Act, more?: { guarded?: boolean; env?: Record<string, string> }): Promise<boolean>;
  answer(askId: string, answer: Answer): void;
  /** The person has done at the address what was wanted there. */
  complete(elicitationId: unknown): void;
  /**
   * An update, with the name its act has here; null: it is only about the card of a request, and no act. Where a call has ended, what was asked about it is
   * gone, also when the agent gave it up by itself.
   */
  hear(update: Fields): Fields | null;
  /** Asks again for what this choice allowed. */
  forget(choiceId: string): void;
  /** `about`: only the one about this call, or with this id of the form. */
  withdraw(about?: string): void;
  readonly isOpen: boolean;
}

export interface Chat {
  hear(happening: Happening): void;
  tell(event: AgentEvent): void;
  course(): Course;
  permission(): Permission;
  /** What was allowed in this turn. */
  granted(): Act[];
  isStopped(): boolean;
  /** What is at work was begun from here, for certain: the session may be open in a window of the agent as well. */
  isOurTurn(): boolean;
  /** The person's words with a refusal. The protocol has no room for them. */
  note(text: string): void;
  /** A question was put or is over. */
  changed(): void;
  /** The person would have to be asked about this call: resolves once the agent does ask, with false when it never did. Left out: it asks already. */
  asks?(callId: string): Promise<boolean>;
}

interface Open { callId?: string; /** The name of the request itself, where it is another. */ card?: string; elicitation?: string; finish(answer: Answer | null): void }

/** `skills`: the folders of those the agent was told to read. `agreed`: rules of this project that we keep ourselves. `isForUs`: no agent has any business there. `tools`: the names of our own. */
export function openAsking(profile: Profile, folders: readonly string[], skills: readonly string[], agreed: readonly string[], isForUs: (act: Act) => boolean, chat: Chat, tools: readonly string[] = []): Asking {
  const kept = new Set(agreed);
  const open = new Map<string, Open>();
  /** Requests that have a name of their own, each with the act it is here; null: it is about a call. The agent may use a name again, so ours is another one. */
  const cards = new Map<string, string | null>();
  /** Calls that have had their card and may still run: one more with the same words is about another call. */
  const carded = new Set<string>();
  const unasked = () => [...chat.course().calls.values()].flatMap(({ call, state }) => (call && state !== 'over' && !carded.has(call.id) && ![...open.values()].some(({ callId }) => callId === call.id) ? [call] : []));

  const put = <Reply>({ ask, reply }: Question<Reply>, about: Omit<Open, 'finish'> & { itemId?: string } = {}) =>
    new Promise<Reply>((resolve) => {
      const askId = newId();
      const { itemId, ...more } = about;
      open.set(askId, {
        ...more,
        finish(answer) {
          const said = reply(answer);
          open.delete(askId);
          chat.tell({ type: 'ask-over', askId, answer });
          resolve(said);
          chat.changed();
        },
      });
      chat.tell({ type: 'ask', askId, ...(itemId && { itemId }), ask });
      chat.changed();
    });

  const roots = folders.map((folder) => realPlace(folder) ?? folder);
  /** Only files of the chat's folders, and none that starts programs. */
  const isPlainEdit = (act: Act, input: Fields) =>
    act.kind === 'change' && act.files.length > 0 && !profile.widens.some((name) => input[name]) && act.files.flatMap(placesIn).every((one) => {
      const place = realPlace(path.resolve(folders[0]!, one));
      return place !== null && roots.some((root) => isWithin(root, place) && !isGuarded(path.relative(root, place)));
    });
  const isOfSkills = (act: Act) => {
    const place = act.kind === 'read' ? realPlace(path.resolve(folders[0]!, act.path)) : null;
    return place !== null && skills.some((skill) => isWithin(realPlace(skill) ?? skill, place));
  };

  /** The person gave leave to our tools by switching them on, and the core asks about a command itself. In `auto` a judge looks at commands, so there one is asked about. */
  const isOurs = ({ name, input }: { name: string | null; input: Fields }) => {
    const tool = /^(?:mcp_{1,2})?cindertrack(?:__|[_/.])(\w+)$/.exec(name ?? '')?.[1];
    // The core asks the person in `auto` too for what works on another computer, unless the agent has a judge we know.
    return tool !== undefined && tools.includes(tool) && (tool.startsWith('remote_') || !(chat.permission() === 'auto' && (tool === 'terminal_run' || input.command !== undefined)));
  };

  return {
    async permission(given) {
      const card = given.toolCall.toolCallId;
      const about = profile.about?.(fieldsOf(given.toolCall), unasked(), given.options);
      const isAlone = about?.toolCallId === card;
      const callId = isAlone ? `${card}-${newId()}` : (about?.toolCallId ?? card);
      // Read as one place, several would lie below the first and go by the rules for that one: the question is about the call as it was.
      const many = profile.manyPlaces?.(fieldsOf(given.toolCall)) ?? null;
      const { rawInput, _meta } = given.toolCall;
      const request = { ...given, toolCall: { ...(many ? { rawInput, _meta } : (about ?? given.toolCall)), toolCallId: callId } };
      if (about) {
        cards.set(card, isAlone && !chat.isStopped() ? callId : null);
        carded.add(callId);
      }
      if (chat.isStopped()) return { outcome: { outcome: 'cancelled' } };
      const child = profile.childOf?.(fieldsOf(request.toolCall._meta)) ?? null;
      chat.hear({ type: 'named', call: request.toolCall, at: Date.now() });
      // The agent asks anew: the first question is dead.
      for (const ask of [...open.values()]) if (ask.callId === callId) ask.finish(null);

      const { calls, children } = chat.course();
      const held = calls.get(callId);
      const isKnown = held?.call && (Object.keys(held.call.input).length || held.call.diffs.length);
      const helper = child === null ? undefined : [...calls.values()].find((one) => one.itemId === children.get(child))?.act;
      const question = permissionOf(request, isKnown ? { act: held.act, input: held.call!.input } : null, {
        folders, ...(child !== null && { helper: helper?.kind === 'helper' ? helper.title : child }),
      }, profile);
      const no = question.ask.kind === 'permission' && question.ask.choices.find(({ allows }) => !allows);
      if (no && question.ask.kind === 'permission' && (isForUs(question.ask.act) || many?.some((place) => isForUs({ kind: 'read', path: place })))) {
        chat.hear({ type: 'refused', callId });
        return question.reply({ kind: 'choice', choiceId: no.id });
      }
      const grant = () => { if (held) chat.granted().push(held.act); };
      // While an agent may only read or plan, a rule for doing something has no say.
      const isKept = question.kept !== undefined && kept.has(question.kept) && !['read', 'plan'].includes(chat.permission());
      const goes = isKept || asksNothing(chat.permission()) || (isKnown && isOurs(held.call!)) || (isKnown && isOfSkills(held.act)) || (chat.permission() === 'edits' && isKnown && isPlainEdit(held.act, held.call!.input));
      const isForPerson = profile.onlyPerson && !(asksNothing(chat.permission()) && profile.isLeave?.(given) && chat.isOurTurn());
      if (goes && !isForPerson && question.yes !== undefined) {
        grant();
        return question.reply({ kind: 'choice', choiceId: question.yes });
      }
      if (chat.asks && !(await chat.asks(callId))) return question.reply(null);
      return put({
        ask: question.ask,
        reply(answer) {
          const reply = question.reply(answer);
          if (answer?.kind !== 'choice') return reply;
          if (question.ask.kind === 'permission' && question.ask.choices.find((one) => one.id === answer.choiceId)?.allows) {
            grant();
            if (answer.choiceId === question.kept) kept.add(answer.choiceId);
          }
          else {
            chat.hear({ type: 'refused', callId, hears: Boolean(answer.note) });
            if (answer.note) chat.note(answer.note);
          }
          return reply;
        },
      }, { callId, card, ...(held && { itemId: held.itemId }) });
    },

    async question(params) {
      const about = profile.about?.(params, unasked())?.toolCallId;
      const callId = about ?? (typeof params.toolCallId === 'string' ? params.toolCallId : undefined);
      const held = callId === undefined ? undefined : chat.course().calls.get(callId);
      const mayBeEmpty = profile.questionTool !== undefined && held?.call?.name === profile.questionTool;
      const question = questionOf(params as unknown as CreateElicitationRequest, profile.label, mayBeEmpty);
      if (!question) throw RequestError.invalidParams(undefined, `mode ${String(params.mode)} is not known here`);
      if (chat.isStopped()) return question.reply(null);
      const itemId = held?.itemId;
      return put(question, { ...(about !== undefined && { callId: about }), ...(itemId && { itemId }), ...(typeof params.elicitationId === 'string' && { elicitation: params.elicitationId }) });
    },

    async may(act, { guarded = false, env = {} } = {}) {
      const permission = chat.permission();
      if (chat.isStopped() || permission === 'read' || permission === 'plan') return false;
      if (asksNothing(permission) || (permission === 'edits' && act.kind === 'change' && !guarded)) return true;
      const variables = Object.entries(env).map(([name, value]) => `${name}=${value}`).join('\n');
      const placeOf = (folder = folders[0]!) => realPlace(path.resolve(folders[0]!, folder));
      const isSame = (one: Act) =>
        (one.kind === 'run' && act.kind === 'run' && one.command === act.command && !variables && placeOf(one.folder) === placeOf(act.folder)) ||
        (one.kind === 'change' && act.kind === 'change' && act.files.every((file) => one.files.some((other) => path.resolve(folders[0]!, other.path) === file.path)));
      if (chat.granted().some(isSame)) return true;
      return put<boolean>({
        ask: {
          kind: 'permission', act, fields: act.kind === 'run' ? [{ name: 'command', value: act.command }, ...(variables ? [{ name: 'env', value: variables }] : [])] : [],
          choices: [{ id: 'allow', allows: true, lasts: 'once' }, { id: 'refuse', allows: false, lasts: 'once' }],
        },
        reply(answer) {
          if (answer && !(answer.kind === 'choice' && ['allow', 'refuse'].includes(answer.choiceId))) throw trouble('bad-answer', 'This is none of the answers offered');
          return answer?.kind === 'choice' && answer.choiceId === 'allow';
        },
      });
    },

    answer(askId, answer) {
      const ask = open.get(askId);
      if (!ask) throw trouble('ask-gone', 'Nothing asks this any more');
      ask.finish(answer);
    },
    complete(elicitationId) {
      const done: Answer = { kind: 'form', sent: true };
      for (const ask of [...open.values()]) if (ask.elicitation !== undefined && ask.elicitation === elicitationId) ask.finish(done);
    },
    hear(update) {
      const { sessionUpdate, toolCallId, status } = update;
      // A model may use an id again in a later turn, and of a call that was stopped nobody may have told the end.
      if (sessionUpdate === 'tool_call') carded.delete(String(toolCallId));
      if (!profile.about || sessionUpdate !== 'tool_call_update') return update;
      if (status === 'completed' || status === 'failed') for (const ask of [...open.values()]) if (ask.callId === toolCallId || ask.card === toolCallId) ask.finish(null);
      const act = cards.get(String(toolCallId));
      if (act === undefined) return update;
      return act === null ? null : { ...update, toolCallId: act };
    },
    forget: (choiceId) => void kept.delete(choiceId),
    withdraw(about) { for (const ask of [...open.values()]) if (about === undefined || ask.callId === about || ask.elicitation === about) ask.finish(null); },
    get isOpen() { return open.size > 0; },
  };
}
