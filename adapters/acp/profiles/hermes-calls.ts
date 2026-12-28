import type { PermissionOption, RequestPermissionRequest, ToolCallContent, ToolCallUpdate } from '@agentclientprotocol/sdk';

import { fieldsOf, type Call, type Fields } from '../profile.ts';

/** What the calls of Hermes' tools are: over the protocol it tells them in words for a person to read, and in its store as the model wrote them. */

export const hermesTools: Record<string, NonNullable<Call['kind']>> = {
  terminal: 'execute', read_file: 'read', write_file: 'edit', patch: 'edit', skill_manage: 'edit', search_files: 'search', web_search: 'search', web_extract: 'fetch',
  browser_navigate: 'fetch', todo: 'todo', delegate_task: 'think',
};

/** A server that came with a session has its number behind its name, and a word before it. */
export const plainName = (name: string): string => name.replace(/^mcp__editor_(.+)_[\da-f]{8}__/, 'mcp__$1__');

/** The files of a patch in the form of `apply_patch`, each with what stood there and what does afterwards, as far as the patch shows it. */
function diffsIn(patch: string): ToolCallContent[] {
  const files: { path: string; isNew: boolean; before: string[]; after: string[] }[] = [];
  for (const line of patch.split('\n')) {
    const [, how, path] = /^\*\*\*\s*(Update|Add|Delete|Move)\s+File:\s*(.+?)\s*$/.exec(line) ?? [];
    if (path) {
      for (const one of how === 'Move' ? path.split(/\s*->\s*/) : [path]) files.push({ path: one, isNew: how === 'Add', before: [], after: [] });
      continue;
    }
    const at = files.at(-1);
    if (!at || !/^[ +-]/.test(line)) continue;
    if (line[0] !== '+') at.before.push(line.slice(1));
    if (line[0] !== '-') at.after.push(line.slice(1));
  }
  const text = (lines: string[]) => lines.map((line) => `${line}\n`).join('');
  return files.map(({ path, isNew, before, after }) => ({ type: 'diff', path, oldText: isNew ? null : text(before), newText: text(after) }));
}

/** A call by the arguments the model gave it. */
export function calledWith(name: string, args: Fields): Pick<ToolCallUpdate, 'name' | 'title' | 'rawInput' | 'content'> {
  const [url] = Array.isArray(args.urls) ? [args.urls.join(' ')] : [];
  const tasks = Array.isArray(args.tasks) ? args.tasks.map((task) => String(fieldsOf(task).goal ?? '')).join('\n') : undefined;
  return {
    name: plainName(name), title: plainName(name),
    rawInput: { ...args, ...(url && { url }), ...(name === 'delegate_task' && { prompt: String(args.goal ?? tasks ?? '') }) },
    ...(name === 'patch' && typeof args.patch === 'string' && { content: diffsIn(args.patch) }),
  };
}

/** What a tool answered, by its own account of how it went. */
export function answeredWith(text: string): Pick<ToolCallUpdate, 'status' | 'content' | 'rawOutput'> {
  const { success, error, exit_code: exitCode, output, content } = jsonIn(text) ?? {};
  const words = [output, content, error].filter((one) => typeof one === 'string' && one).join('\n') || (typeof exitCode === 'number' ? '' : text);
  return {
    status: success === false || error || (typeof exitCode === 'number' && exitCode !== 0) ? 'failed' : 'completed',
    content: words ? [{ type: 'content', content: { type: 'text', text: words } }] : [], rawOutput: { exit_code: exitCode },
  };
}

/** Null: these are words. */
const jsonIn = (text: string): Fields | null => {
  try { return fieldsOf(JSON.parse(text)); } catch { return null; }
};
/** How the live update of a tool says what it was given. */
const inWords: Record<string, (text: string, rest: string) => Fields> = {
  terminal: (text) => ({ command: text.replace(/^\$ /, '') }),
  search_files: (text, rest) => ({ pattern: /^Searching for '([\s\S]*)' \((?:content|files)\)/.exec(text)?.[1] ?? rest }),
  web_search: (text, rest) => ({ query: /^Searching the web for: ([\s\S]+)/.exec(text)?.[1] ?? rest }),
  web_extract: (_, rest) => ({ url: rest }),
  delegate_task: (text, rest) => ({ prompt: text.replace(/^Delegating (?:task:|\d+ tasks)\s*/, ''), description: rest }),
  // The place says which file, and what happens to it comes with the question or in the end.
  read_file: () => ({}), write_file: () => ({}), patch: () => ({}),
};

const partsOf = ({ content }: Fields): Fields[] => (Array.isArray(content) ? content.map(fieldsOf) : []);
const textIn = (parts: Fields[]) => parts.map((part) => fieldsOf(part.content).text).filter((one) => typeof one === 'string').join('\n');

/** The beginning of a call, as the protocol would have it: its name, and what it was given. */
function begun(update: Fields): Fields {
  const [, name = '', rest = ''] = /^([\w.-]+)(?:: ([\s\S]*))?$/.exec(String(update.title ?? '')) ?? [];
  const parts = partsOf(update);
  const text = textIn(parts);
  const given = fieldsOf(update.rawInput);
  const { kind: _, ...others } = update;
  return {
    ...others, name: plainName(name) || update.title, title: plainName(name) || update.title, content: parts.filter(({ type }) => type === 'diff'),
    // Words that fit no form are shown as they are.
    rawInput: Object.keys(given).length ? given : inWords[name]?.(text, rest) ?? jsonIn(text) ?? (text ? { text } : {}),
  };
}

/** What Hermes says to the person who types there, and not the model: that a message was steered, that our tools were bound anew, or that a turn was interrupted. Its replies have a name each. */
export const receipts = /^(?:⏩ Steer queued for the active turn: |Editor MCP tools changed \(servers: |Operation interrupted: waiting for model response \()/;

/** `Profile.heard`. */
export function heard(update: Fields, isFolding: boolean): Fields | null {
  const { kind: _, ...others } = update;
  if (update.sessionUpdate === 'tool_call') return begun(update);
  // What kind of tool it is our table says better, by its name.
  if (update.sessionUpdate === 'tool_call_update') return others;
  // The setting we choose the mode by is told of right after it, and calls it by the name we know.
  if (update.sessionUpdate === 'current_mode_update') return null;
  if (update.sessionUpdate !== 'agent_message_chunk' || update.messageId !== undefined) return update;
  const text = String(fieldsOf(update.content).text ?? '');
  if (isFolding && /^(?:Compressed|Context compressed)/.test(text)) return { sessionUpdate: 'compaction_update', status: 'completed', summary: [{ type: 'text', text: text.trim() }] };
  return receipts.test(text) ? null : update;
}

/** Hermes offers a yes for the session to leave alone. A consent, such as to pay, is for this once, and so are the few commands it guards most. */
const mayLast = (options: readonly PermissionOption[]) => options.some(({ optionId }) => optionId === 'allow_session');

/** `Profile.isLeave`: an edit; and what Hermes would also take a yes for the session to, which its own `/yolo` passes over as well, as over no consent. */
export const isLeave = ({ toolCall: { toolCallId }, options }: RequestPermissionRequest): boolean =>
  toolCallId.startsWith('edit-approval-') || (toolCallId.startsWith('perm-check-') && mayLast(options));

/** Tools below which commands run that no call of their own tells of. */
const runCommands = new Set(['terminal', 'execute_code', 'delegate_task']);

/** `Profile.about`: a card has a name of its own (`perm-check-3`, `edit-approval-1`), and a form has none. */
export function about(request: Fields, open: readonly Call[], options: readonly PermissionOption[] = []): ToolCallUpdate | null {
  if (request.mode === 'form') {
    const call = open.findLast(({ name }) => name === 'clarify');
    return call ? { toolCallId: call.id } : null;
  }
  const its = request as unknown as ToolCallUpdate;
  const { command, description, tool, arguments: given, ...more } = fieldsOf(request.rawInput);
  if (typeof command === 'string') {
    const call = open.find(({ name, input }) => name === 'terminal' && input.command === command);
    // Whatever wants a yes comes in the form of a command. It is none where a plugin has a rule for a tool, where another tool is at work alone, or where no call has
    // these words and the yes is for this once.
    const ruled = /^<(.+)> \(plugin approval rule\)$/.exec(command)?.[1];
    const only = open.length === 1 ? open[0]!.name : null;
    if (!call && (ruled || !mayLast(options) || (only && !runCommands.has(only)))) {
      const name = ruled ? plainName(ruled) : (only ?? 'your consent');
      return { ...its, name, title: name, content: [], rawInput: { request: command, description } };
    }
    // Why Hermes takes it for dangerous is a field of the card, which no rule for commands knows: so the person sees each one.
    return { ...its, toolCallId: call?.id ?? its.toolCallId, name: 'terminal', title: 'terminal', content: [], rawInput: { command, danger: description || 'dangerous' } };
  }
  if (typeof tool === 'string') {
    const args = fieldsOf(given);
    const call = open.find(({ name, places }) => name === tool && (typeof args.path !== 'string' || places.includes(args.path)));
    return { ...its, toolCallId: call?.id ?? its.toolCallId, content: its.content, ...calledWith(tool, args) };
  }
  // Such as a warning about what a model costs. Its words are the reason.
  return { ...its, name: its.title, content: [], rawInput: { ...more, description: textIn(partsOf(request)) } };
}

/** The result of a command is told as a list of what is in it. */
export function tidy(text: string): { text: string; exitCode?: number } {
  const [whole, output = '', code, rest = ''] = /^terminal result(?:\n- \*\*output:\*\* ([\s\S]*))?\n- \*\*exit_code:\*\* (-?\d+)([\s\S]*)$/.exec(text) ?? [];
  return whole === undefined ? { text } : { text: [output, rest.trim()].filter(Boolean).join('\n'), exitCode: Number(code) };
}
