import type { AgentOptions, StartInput } from '../../protocol/commands.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import { wantsClosed } from '../closed.ts';
import { createDialogs, dialogAsk, permissionAsk, reply } from '../pi/asks.ts';
import type { Course } from '../pi/events.ts';
import { placeOf } from '../pi/judge.ts';
import type { Link } from '../pi/link.ts';
import { about } from './about.ts';
import { asAsked, goesUnasked, placesAsked, saysTheSame } from './judge.ts';

/** Dialogs that want no answer. */
const quiet = new Set(['notify', 'setStatus', 'setWidget', 'setTitle', 'set_editor_text', 'open_url']);
const setupLimit = 30_000;

interface Ports {
  course: Course;
  tell(event: AgentEvent): void;
  start: Pick<StartInput, 'folder' | 'moreFolders' | 'tools' | 'closed' | 'handsOff'>;
  home: string;
  /** As they are now: the permission may change in a chat. */
  options: Pick<AgentOptions, 'permission'>;
  link(): Link | null;
  /** Somebody can answer. */
  isOpen(): boolean;
}

/** What OMP asks: before it acts, and what an extension of the person's wants to know. */
export function createAsking({ course, tell, start, home, options, link, isOpen }: Ports) {
  const { folder, moreFolders, tools, closed = [] } = start;
  const dialogs = createDialogs(course, tell);
  /** The dialogs of OMP by its ids, as questions of ours. */
  const asked = new Map<unknown, string>();
  const say = (level: 'info' | 'warning', text: string) => tell({ type: 'said', itemId: newId(), level, text });

  function onApproval(request: Record<string, any>): void {
    // Never the answer for the whole session: what it allowed nobody could take back here.
    const choose = (goes: boolean) => {
      const value = goes ? 'Approve' : 'Deny';
      link()?.tell({ type: 'extension_ui_response', id: request.id, ...(request.options.includes(value) ? { value } : { cancelled: true }) });
    };
    const [first = '', ...lines] = String(request.title).split('\n');
    const tool = first.replace('Allow tool: ', '');
    // Without hands there is nothing else, whoever brought it. The core asks for ours itself.
    if (start.handsOff) return choose(!course.stopping && (tools?.names.includes(tool) ?? false));
    // A tool that a command calls has no row of its own.
    const isNested = request.parentToolCallId !== undefined;
    const row = course.calls.findLast(({ callId }) => callId === (request.parentToolCallId ?? request.toolCallId));
    const call = isNested ? undefined : row;
    const input = call ? call.input : lines.length > 0 ? { details: lines.join('\n') } : {};
    const act = call?.act ?? { kind: 'other' as const, name: tool, input };
    // The call may be one nobody here can read, or an extension has changed it: then only the question names the file.
    const place = (path: string) => placeOf(path, folder, home) ?? path;
    const files = placesAsked(tool, lines).map((path) => ({ path: place(path), how: 'edit' as const }));
    if ([act, { kind: 'change' as const, files }].some((one) => wantsClosed(closed, one, { folder, home, permission: options.permission }))) {
      if (call) call.refused = true;
      return choose(false);
    }
    if (course.stopping) return choose(false);
    const isOfMode = request.options.includes(`Approve ${tool} for this session`);
    const wish = { tool, input, lines, isNested, isOfMode };
    if (goesUnasked(options.permission, wish, { folder, moreFolders, home, goalTools: tools !== null })) return choose(true);
    // Of a tool that a command calls there is no call to hold the question against: its words are all there is.
    const card = isNested || saysTheSame(wish) ? { act, input, reason: isOfMode ? undefined : lines.join('\n') } : asAsked(wish, act, place);
    asked.set(request.id, dialogs.ask(permissionAsk(card.act, card.input, card.reason), (answer) => {
      const goes = answer?.kind === 'choice' && answer.choiceId === 'yes';
      if (call) call.refused = answer !== null && !goes;
      const note = answer?.kind === 'choice' ? answer.note?.trim() : undefined;
      const to = link();
      if (!note || !to) return choose(goes);
      // OMP has no place for a reason. As a steered message the model reads it right behind the answer, if OMP has it before the answer; behind "/" it would be a command.
      const steered = { message: null, body: { message: note.startsWith('/') ? `> ${note}` : note } };
      course.steered.push(steered);
      to.ask({ type: 'prompt', ...steered.body, streamingBehavior: 'steer' }, setupLimit)
        .catch(() => { course.steered = course.steered.filter((one) => one !== steered); })
        .finally(() => choose(goes));
    }, row?.itemId));
  }

  return {
    ...dialogs,
    hear(request: Record<string, any>): void {
      if (request.method === 'cancel') return dialogs.withdraw(asked.get(request.targetId) ?? '');
      if (request.method === 'notify') return say(request.notifyType === 'warning' || request.notifyType === 'error' ? 'warning' : 'info', String(request.message));
      if (request.approval === true && request.options?.includes('Approve')) return onApproval(request);
      if (quiet.has(request.method)) return;
      const ask = dialogAsk(request);
      if (ask && isOpen()) return void asked.set(request.id, dialogs.ask(ask, (answer) => link()?.tell(reply(request, answer))));
      if (ask) say('info', `An extension of ${about.label} asked something while it started and got no answer: ${request.title}`);
      // OMP would wait for ever for an answer that nobody here can give.
      link()?.tell(reply(request, null));
    },
  };
}
