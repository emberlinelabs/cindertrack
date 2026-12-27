import { z } from 'zod';

import type { Act, Answer, Ask } from '../../protocol/events.ts';
import { isCompound } from '../kept.ts';
import { bareCommand } from './items.ts';

type Permission = Extract<Ask, { kind: 'permission' }>;
type Choice = Permission['choices'][number];
type Question = Extract<Ask, { kind: 'question' }>['questions'][number];
type Replies = Extract<Answer, { kind: 'replies' }>['replies'];

/** What came before the request and belongs to it. */
export interface Known {
  /** The act it is about: a request for a change names no files. */
  act?: Act;
  helper?: string;
  verdict?: string;
}

export interface OpenAsk {
  ask: Ask;
  /** The answer in Codex's words. Throws when it does not fit the question; the question then stays open. */
  reply(answer: Answer): unknown;
  /** What Codex is told when the turn is stopped. */
  refusal: { result: unknown } | { error: string };
  /** Leave to call a tool of an MCP server. */
  isToolCall?: true;
  /** The answer as it may be written down. */
  shown(answer: Answer): Answer;
}

const reason = z.string().nullish();
const RequestSchema = z.discriminatedUnion('method', [
  z.object({
    method: z.literal('item/commandExecution/requestApproval'),
    params: z.looseObject({
      kind: z.string().default('command'), reason, command: z.string().nullish(), cwd: z.string().nullish(),
      networkApprovalContext: z.looseObject({ host: z.string(), protocol: z.string() }).nullish(), additionalPermissions: z.unknown().optional(),
      availableDecisions: z.array(z.union([z.string(), z.record(z.string(), z.unknown())])).nullish(),
    }),
  }),
  z.object({ method: z.literal('item/fileChange/requestApproval'), params: z.looseObject({ reason }) }),
  z.object({ method: z.literal('item/permissions/requestApproval'), params: z.looseObject({ reason, permissions: z.record(z.string(), z.unknown()) }) }),
  z.object({
    method: z.literal('item/tool/requestUserInput'),
    params: z.looseObject({ questions: z.array(z.object({
      id: z.string(), header: z.string().default(''), question: z.string(), isOther: z.boolean().default(true), isSecret: z.boolean().default(false),
      options: z.array(z.object({ label: z.string(), description: z.string().default('') })).nullish(),
    })) }),
  }),
  z.object({
    method: z.literal('mcpServer/elicitation/request'),
    params: z.looseObject({ serverName: z.string(), mode: z.string(), message: z.string().default(''), url: z.string().optional(), requestedSchema: z.unknown().optional(), _meta: z.record(z.string(), z.unknown()).nullish() }),
  }),
]);

/** Characters that hide or turn a text around are written out, so that a reason cannot pose as something else. */
const plain = (text: string) => text.replace(/[^\P{C}\n\t]/gu, (sign) => `\\u{${sign.codePointAt(0)!.toString(16)}}`);

const EntrySchema = z.array(z.object({ access: z.string(), path: z.looseObject({ type: z.string(), path: z.string().optional(), pattern: z.string().optional(), value: z.looseObject({ kind: z.string(), path: z.string().nullish(), subpath: z.string().nullish() }).optional() }) })).min(1);
const known = new Set(['threadId', 'turnId', 'itemId', 'startedAtMs', 'approvalId', 'availableDecisions', 'reason']);

/** Every field with a value, by its name. Nothing is left out but numbers that only programs need. */
function fieldsOf(value: unknown, name = ''): Permission['fields'] {
  if (value === null || value === undefined) return [];
  const field = (text: string) => [{ name, value: plain(text) }];
  if (typeof value !== 'object') return field(String(value));
  const entries = EntrySchema.safeParse(value);
  if (entries.success) {
    return field(entries.data.map(({ access, path: { type, path, pattern, value: special } }) => `${access} ${path ?? pattern ?? [special?.kind ?? type, special?.path, special?.subpath].filter(Boolean).join(' ')}`).join('\n'));
  }
  if (Array.isArray(value)) return value.length === 0 ? [] : field(value.map((one) => (typeof one === 'string' ? one : JSON.stringify(one))).join('\n'));
  return Object.entries(value).flatMap(([key, one]) => (!name && known.has(key) ? [] : fieldsOf(one, name ? `${name}.${key}` : key)));
}

const quoted = (words: string[]) => words.map((word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`)).join(' ');
/** Every command that begins so is allowed from then on: the sign at the end says that more may follow. */
export const shownCommand = (words: string[]): string => `${plain(quoted(words))} …`;
const RuleSchema = z.union([
  z.object({ acceptWithExecpolicyAmendment: z.object({ execpolicy_amendment: z.array(z.string()) }) }),
  z.object({ applyNetworkPolicyAmendment: z.object({ network_policy_amendment: z.object({ host: z.string(), action: z.string() }) }) }),
]);

const once: Choice = { id: 'accept', allows: true, lasts: 'once' };
const forChat: Choice = { id: 'acceptForSession', allows: true, lasts: 'chat' };
const no: Choice = { id: 'decline', allows: false, lasts: 'once' };
/** No, and the turn ends. */
const noAndStop: Choice = { id: 'cancel', allows: false, lasts: 'turn' };
const plainChoices = [once, forChat, no, noAndStop];

function permission(ask: Omit<Permission, 'kind'>, answers: Record<string, unknown>, refusal: unknown): OpenAsk {
  return {
    ask: { kind: 'permission', ...ask },
    reply(answer) {
      if (answer.kind !== 'choice') throw new Error('This request takes one of its choices as an answer');
      if (!Object.hasOwn(answers, answer.choiceId)) throw new Error(`There is no such choice: ${answer.choiceId}`);
      return answers[answer.choiceId];
    },
    refusal: { result: refusal },
    shown: (answer) => answer,
  };
}

/** What a yes for the chat is about, in words. */
const ruleFor = (act: Act): { rule?: string } => {
  const words = act.kind === 'run' ? act.command : act.kind === 'fetch' ? act.address : act.kind === 'change' ? act.files.map(({ path }) => path).join('\n') : '';
  return words ? { rule: words } : {};
};

const withoutNulls = (value: unknown): unknown =>
  value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter(([, one]) => one !== null).map(([key, one]) => [key, withoutNulls(one)])) : value;

/** Null: not a request for a person. `undrawable`: it is one, but cannot be shown; Codex gets `result`. */
export function readAsk(request: { method: string; params: unknown }, before: Known): OpenAsk | { undrawable: string; result: unknown } | null {
  const read = RequestSchema.safeParse(request);
  if (!read.success) return null;
  const { method, params } = read.data;
  const common = { ...(before.helper && { helper: before.helper }), ...('reason' in params && typeof params.reason === 'string' && params.reason && { reason: plain(params.reason) }) };
  const fields = [...fieldsOf(params), ...(before.verdict ? [{ name: 'judge', value: plain(before.verdict) }] : [])];

  switch (method) {
    case 'item/commandExecution/requestApproval': {
      const { kind, command, cwd, networkApprovalContext: net, availableDecisions } = params;
      const folder = cwd ? { folder: cwd } : {};
      const isCommand = kind === 'command' || kind === 'humanCommand';
      const act: Act = isCommand && command ? { kind: 'run', command: plain(bareCommand(command)), ...folder }
        : isCommand && net ? { kind: 'fetch', address: `${net.protocol}://${net.host}` }
          : { kind: 'other', name: kind, input: { ...(command && { text: command }), ...folder } };
      if (isCommand && command && !net && !params.additionalPermissions) fields.push({ name: 'sandbox', value: 'A yes runs this without the sandbox' });

      const answers: Record<string, unknown> = {};
      const choices: Choice[] = [];
      const offer = (choice: Choice, decision: unknown) => {
        choices.push(choice);
        answers[choice.id] = { decision };
      };
      for (const [index, decision] of (availableDecisions ?? plainChoices.map(({ id }) => id)).entries()) {
        const simple = plainChoices.find(({ id }) => id === decision);
        const rule = RuleSchema.safeParse(decision);
        // Codex takes `decline` also when it does not list it (0.180); without it the only no would end the turn.
        if (decision === 'cancel' && !answers.decline) offer(no, 'decline');
        // For the chat Codex keeps exactly this command in this folder, or this address.
        if (simple) offer(simple === forChat ? { ...forChat, ...ruleFor(act) } : simple, decision);
        // The beginning of one of several commands is no rule for all of them. Codex also proposes the whole line, as one word of a shell.
        else if (rule.success && 'acceptWithExecpolicyAmendment' in rule.data) {
          const words = rule.data.acceptWithExecpolicyAmendment.execpolicy_amendment;
          if (act.kind !== 'run' || !isCompound(act.command) || words.some((word) => plain(word) === act.command)) offer({ id: `rule-${index}`, allows: true, lasts: 'always', rule: shownCommand(words) }, decision);
        }
        else if (rule.success && 'applyNetworkPolicyAmendment' in rule.data) {
          const { host, action } = rule.data.applyNetworkPolicyAmendment.network_policy_amendment;
          offer({ id: `rule-${index}`, allows: action === 'allow', lasts: 'always', rule: plain(`${action} ${host}`) }, decision);
        }
      }
      if (!answers.decline) offer(no, 'decline');
      return permission({ act, fields, ...common, choices: kind === 'humanCommand' ? [once, no] : choices }, answers, { decision: 'cancel' });
    }

    case 'item/fileChange/requestApproval': {
      const act = before.act?.kind === 'change' ? before.act : { kind: 'change' as const, files: [] };
      if (act.files.length === 0) fields.push({ name: 'files', value: 'Codex did not say which files' });
      // For the chat it keeps these files, whatever is written into them.
      const choices = plainChoices.map((choice) => (choice === forChat ? { ...forChat, ...ruleFor(act) } : choice));
      return permission({ act, fields, ...common, choices }, Object.fromEntries(plainChoices.map(({ id }) => [id, { decision: id }])), { decision: 'cancel' });
    }

    case 'item/permissions/requestApproval': {
      const permissions = withoutNulls(params.permissions);
      const refused = { permissions: {}, scope: 'turn' };
      return permission(
        { act: { kind: 'other', name: 'permissions', input: permissions }, fields, ...common, choices: [{ id: 'turn', allows: true, lasts: 'turn' }, { id: 'session', allows: true, lasts: 'chat', rule: fieldsOf(permissions).map(({ name, value }) => `${name}: ${value}`).join('\n') }, no] },
        { turn: { permissions, scope: 'turn' }, session: { permissions, scope: 'session' }, decline: refused }, refused,
      );
    }

    case 'item/tool/requestUserInput': {
      const { questions } = params;
      return {
        ask: { kind: 'question', questions: questions.map(({ id, header, question, options, isOther }) => ({
          id, text: plain(question), ...(header && { label: plain(header) }), many: false, free: isOther || !options?.length,
          options: (options ?? []).map(({ label, description }) => ({ id: label, label, ...(description && { note: description }) })),
        })) },
        reply(answer) {
          const replies = repliesOf(answer);
          return { answers: Object.fromEntries(questions.map(({ id, question }) => {
            const answers = [...(replies[id]?.options ?? []), replies[id]?.text?.trim() ?? ''].filter(Boolean);
            if (!answers.length) throw new Error(`Not answered: ${question}`);
            return [id, { answers }];
          })) };
        },
        refusal: { error: 'The person did not answer' },
        shown(answer) {
          if (answer.kind !== 'replies') return answer;
          const secret = new Set(questions.filter(({ isSecret }) => isSecret).map(({ id }) => id));
          return { ...answer, replies: Object.fromEntries(Object.entries(answer.replies).map(([id, reply]) => [id, secret.has(id) ? { options: [] } : reply])) };
        },
      };
    }

    case 'mcpServer/elicitation/request':
      return elicitation(params, fields, common);
  }
}

function repliesOf(answer: Answer): Replies {
  if (answer.kind !== 'replies') throw new Error('This question takes replies as an answer');
  return answer.replies;
}

const OptionSchema = z.object({ const: z.string(), title: z.string().optional() });
const PartSchema = z.looseObject({
  type: z.string(), title: z.string().optional(), description: z.string().optional(), enum: z.array(z.string()).optional(), enumNames: z.array(z.string()).optional(), oneOf: z.array(OptionSchema).optional(),
  items: z.looseObject({ enum: z.array(z.string()).optional(), anyOf: z.array(OptionSchema).optional() }).optional(),
});
const FormSchema = z.object({ properties: z.record(z.string(), PartSchema), required: z.array(z.string()).default([]) });

type Elicitation = Extract<z.infer<typeof RequestSchema>, { method: 'mcpServer/elicitation/request' }>['params'];

function elicitation({ serverName, mode, message, url, requestedSchema, _meta }: Elicitation, fields: Permission['fields'], common: { helper?: string }): ReturnType<typeof readAsk> {
  const refused = { action: 'cancel', content: null, _meta: null };
  const noes = { decline: { action: 'decline', content: null, _meta: null }, cancel: refused };

  if (_meta?.codex_approval_kind === 'mcp_tool_call') {
    const lasting = (['session', 'always'] as const).filter((how) => Array.isArray(_meta.persist) && _meta.persist.includes(how));
    const yes = (persist: string | null) => ({ action: 'accept', content: {}, _meta: persist && { persist } });
    return { isToolCall: true, ...permission({
      act: { kind: 'other', name: `${serverName}.${String(_meta.tool_name)}`, input: _meta.tool_params }, fields, ...common,
      choices: [once, ...lasting.map((id): Choice => ({ id, allows: true, lasts: id === 'session' ? 'chat' : 'always', rule: `${serverName}.${String(_meta.tool_name)}` })), no, noAndStop],
    }, { accept: yes(null), ...Object.fromEntries(lasting.map((how) => [how, yes(how)])), ...noes }, refused) };
  }
  if (mode === 'url' && url) {
    return permission({ act: { kind: 'fetch', address: url }, fields, ...common, choices: [once, no, noAndStop] }, { accept: { action: 'accept', content: null, _meta: null }, ...noes }, refused);
  }
  const form = FormSchema.safeParse(requestedSchema);
  if (!['form', 'openai/form', 'openaiForm'].includes(mode) || !form.success) {
    return { undrawable: `${serverName} asked for something CinderTrack cannot show (${mode})`, result: refused };
  }
  const parts = Object.entries(form.data.properties);
  if (parts.length === 0) {
    return permission({ act: { kind: 'other', name: serverName, input: { message } }, fields, ...common, choices: [once, no, noAndStop] }, { accept: { action: 'accept', content: {}, _meta: null }, ...noes }, refused);
  }
  const questions = parts.map(([id, part], index): Question => {
    const options = (part.oneOf ?? part.items?.anyOf)?.map((option) => ({ id: option.const, label: option.title ?? option.const }))
      ?? (part.enum ?? part.items?.enum)?.map((value, at) => ({ id: value, label: part.enumNames?.[at] ?? value }))
      ?? (part.type === 'boolean' ? ['true', 'false'].map((value) => ({ id: value, label: value })) : []);
    const text = [index === 0 && `${serverName}: ${message}`, part.title ?? id, part.description].filter(Boolean).join('\n');
    return { id, text: plain(text), options, many: part.type === 'array', free: options.length === 0 };
  });
  return {
    ask: { kind: 'question', questions },
    reply(answer) {
      const replies = repliesOf(answer);
      const content = parts.flatMap(([id, part]): [string, unknown][] => {
        const { options = [], text = '' } = replies[id] ?? {};
        const value = options[0] ?? text;
        if (part.type === 'array' ? options.length === 0 : value === '') {
          if (form.data.required.includes(id)) throw new Error(`Not answered: ${part.title ?? id}`);
          return [];
        }
        if (part.type === 'array') return [[id, options]];
        if (part.type === 'boolean') return [[id, value === 'true']];
        if (part.type !== 'number' && part.type !== 'integer') return [[id, value]];
        if (!Number.isFinite(Number(value))) throw new Error(`Not a number: ${part.title ?? id}`);
        return [[id, Number(value)]];
      });
      return { action: 'accept', content: Object.fromEntries(content), _meta: null };
    },
    refusal: { result: refused },
    shown: (answer) => answer,
  };
}
