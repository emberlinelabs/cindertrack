import type { CanUseTool, ElicitationRequest, ElicitationResult, OnElicitation, PermissionResult, PermissionUpdate } from '@anthropic-ai/claude-agent-sdk';
import fs from 'node:fs';

import { isKept, type AgentEvent, type Answer, type Ask } from '../../protocol/events.ts';
import { actOf, isFields, type Fields } from './acts.ts';
import { isCompound, keptFor } from '../kept.ts';
import { changeOnDisk, withoutShown } from '../planned.ts';
import { bringsCommand } from './folder.ts';

type Of<Kind extends string, Union extends { kind: string }> = Extract<Union, { kind: Kind }>;
type Permission = Of<'permission', Ask>;
type Question = Of<'question', Ask>;
type Replies = Of<'replies', Answer>;

export const trouble = (code: string, text: string) => Object.assign(new Error(text), { code });

/** Signs that hide text or turn it round. An emoji may hold some of them and stays as it is. */
const hidden = /\r(?!\n)|(?![\r\n\t])[\p{Cc}\p{Cf}]|[\u2028\u2029\u115F\u1160\u2800\u3164\uFFA0\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/gu;

/** The same, with everything written out that a person would not see. */
export function visible<T>(value: T): T {
  if (typeof value === 'string') {
    const pieces = value.split(/(\p{RGI_Emoji})/v);
    const written = pieces.map((piece, at) => (at % 2 ? piece : piece.replace(hidden, (sign) => `\\u{${sign.codePointAt(0)!.toString(16).toUpperCase()}}`)));
    return written.join('') as T;
  }
  if (Array.isArray(value)) return value.map(visible) as T;
  if (isFields(value)) return Object.fromEntries(Object.entries(value).map(([key, one]) => [visible(key), visible(one)])) as T;
  return value;
}

const asText = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value, null, 2));
const fieldsOf = (values: Fields) => Object.entries(values).flatMap(([name, value]) => (value === undefined ? [] : [{ name, value: asText(value) }]));

// ---- A tool that asks to be used

const places = { chat: 'session', project: 'localSettings', always: 'userSettings' } as const;
type Lasting = Extract<PermissionUpdate, { type: 'addRules' | 'replaceRules' | 'addDirectories' }>;

/** Only what opens a rule or a folder. A suggested change of mode would change the person's own choice behind their back. */
const lastingOf = (suggestions: PermissionUpdate[] = []) =>
  suggestions.filter(
    (one): one is Lasting => one.type === 'addDirectories' || ((one.type === 'addRules' || one.type === 'replaceRules') && one.behavior === 'allow'),
  );

/** As it would stand in a settings file. */
const spelled = (one: Lasting) =>
  one.type === 'addDirectories'
    ? one.directories
    : one.rules.map(({ toolName, ruleContent }) => (ruleContent === undefined ? toolName : `${toolName}(${ruleContent})`));

type Asked = Parameters<CanUseTool>[2];

/** What a tool makes of the text of a file. Null: it is not said, as with a cell of a notebook, or it will not work. */
function madeOf(tool: string, { content, old_string: old, new_string: next, replace_all: isAll }: Fields, before: string): string | null {
  if (tool === 'Write') return typeof content === 'string' ? content : null;
  if (tool !== 'Edit' || typeof old !== 'string' || typeof next !== 'string' || !before.includes(old)) return null;
  // As a function, for a text may hold signs that mean something to `replace`.
  return isAll === true ? before.replaceAll(old, () => next) : before.replace(old, () => next);
}

function permissionOf(tool: string, input: Fields, asked: Asked, helper: string | undefined, { isBare, folder }: { isBare: boolean; folder: string }): Permission {
  const act = actOf(tool, input);
  // Nobody has written yet: what will change, and what goes when a file is written over, can only be seen on the disk.
  if (act.kind === 'change') act.files = act.files.map((file) => ({ ...file, ...(tool === 'Write' && { how: fs.existsSync(file.path) ? 'edit' as const : 'new' as const }), ...changeOnDisk(file.path, (before) => madeOf(tool, input, before)) }));
  const rule = lastingOf(asked.suggestions).flatMap(spelled).join(', ');
  // For good would be for every command there may be.
  const mayLast = !bringsCommand(tool) && rule && !asked.suppressAlwaysAllowRule && !asked.matchedAskRule && !asked.autoModeUnchecked;
  const yes: Permission['choices'] = [{ id: 'once', allows: true, lasts: 'once' }];
  // For more than one command Claude proposes a rule for the beginning of each, which would let others through: this one is kept by us, whole.
  const kept = mayLast && act.kind === 'run' && isCompound(act.command) ? keptFor(act, input, { folder }) : null;
  if (kept) yes.push(kept);
  // Without the settings of the project there is no place for a rule of it.
  if (mayLast && !kept) for (const lasts of isBare ? (['chat', 'always'] as const) : (['chat', 'project', 'always'] as const)) yes.push({ id: lasts, allows: true, lasts, rule });
  const no: Permission['choices'] = [{ id: 'no', allows: false, lasts: 'once' }];
  return {
    kind: 'permission',
    act,
    fields: [
      ...fieldsOf(withoutShown(act, input, ['content', 'old_string', 'new_string', 'new_source'])).filter(({ name, value }) => !(name === 'replace_all' && value === 'false')),
      ...fieldsOf({
        // What it says of every command is no reason.
        blockedPath: asked.blockedPath, decisionReason: asked.decisionReason === 'This command requires approval' ? undefined : asked.decisionReason, autoModeUnchecked: asked.autoModeUnchecked,
        mcpServer: asked.mcpServer && `${asked.mcpServer.name} (${asked.mcpServer.source})`,
      }),
    ],
    ...(act.kind === 'run' && act.note && { reason: act.note }),
    // What stands first is what one stray key takes.
    choices: asked.defaultToNo ? [...no, ...yes] : [...yes, ...no],
    ...(helper && { helper }),
  };
}

function permissionAnswer(ask: Permission, asked: Asked, answer: Answer): PermissionResult {
  const choice = answer.kind === 'choice' ? ask.choices.find((one) => one.id === answer.choiceId) : undefined;
  if (answer.kind !== 'choice' || !choice) throw trouble('wrong-answer', 'This is not one of the answers');
  if (!choice.allows) return { behavior: 'deny', message: `The person said no to this call${answer.note ? `, and wrote: ${answer.note}` : '.'}` };
  if (choice.lasts === 'once' || isKept(choice.id)) return { behavior: 'allow' };
  const destination = places[choice.id as keyof typeof places];
  return { behavior: 'allow', updatedPermissions: lastingOf(asked.suggestions).map((one) => ({ ...one, destination })) };
}

// ---- Questions of Claude, and forms of a server

function questionOf(input: Fields): Question {
  const questions = Array.isArray(input.questions) ? input.questions.filter(isFields) : [];
  return {
    kind: 'question',
    questions: questions.map((question, at) => ({
      id: String(at),
      text: String(question.question),
      ...(typeof question.header === 'string' && { label: question.header }),
      options: (Array.isArray(question.options) ? question.options.filter(isFields) : []).map((option, index) => ({
        id: String(index),
        label: String(option.label),
        note: [option.description, option.preview].filter(Boolean).join('\n\n'),
      })),
      many: question.multiSelect === true,
      free: true,
    })),
  };
}

function picksOf(ask: Question, answer: Replies, id: string): string[] {
  const reply = answer.replies[id];
  const options = ask.questions.find((question) => question.id === id)?.options ?? [];
  const labels = (reply?.options ?? []).map((pick) => options.find((option) => option.id === pick)?.label);
  if (labels.includes(undefined)) throw trouble('wrong-answer', 'This is not one of the answers');
  return [...(labels as string[]), reply?.text ?? ''].filter(Boolean);
}

/** Claude finds an answer by the text of its question. One that was passed over is left out. */
function questionAnswer(input: Fields, ask: Question, answer: Answer): PermissionResult {
  if (answer.kind !== 'replies') throw trouble('wrong-answer', 'This is not an answer to a question');
  const questions = input.questions as Array<{ question: string }>;
  const answers = ask.questions.flatMap(({ id }) => {
    const picks = picksOf(ask, answer, id);
    return picks.length > 0 ? [[questions[Number(id)]!.question, picks.join(', ')]] : [];
  });
  return { behavior: 'allow', updatedInput: { ...input, answers: Object.fromEntries(answers) } };
}

const formOf = (request: ElicitationRequest): Ask => ({
  kind: 'form',
  server: request.serverName,
  text: request.message,
  ...(request.mode === 'url' ? { address: request.url ?? '' } : { schema: request.requestedSchema ?? {} }),
});

function formAnswer(request: ElicitationRequest, answer: Answer): ElicitationResult {
  if (answer.kind !== 'form') throw trouble('wrong-answer', 'This is not an answer to a form');
  if (!answer.sent) return { action: 'decline' };
  if (request.mode === 'url') return { action: 'accept' };
  const properties = isFields(request.requestedSchema?.properties) ? request.requestedSchema.properties : {};
  // A name with hidden signs was shown with them written out, and comes back like that.
  const names = new Map(Object.keys(properties).map((name) => [visible(name), name]));
  const values = Object.entries(answer.values ?? {}).map(([name, value]) => [names.get(name) ?? name, value]);
  return { action: 'accept', content: Object.fromEntries(values) };
}

// ---- Waiting

export interface Asks {
  canUseTool: CanUseTool;
  onElicitation: OnElicitation;
  answer(askId: string, answer: Answer): void;
  /** Asks again for what this choice allowed. */
  forget(choiceId: string): void;
  /** The person is asked something now. */
  isOpen(): boolean;
  /** Nobody waits for an answer any more. */
  drop(): void;
}

/** Where a program is named, a word that only the shell makes into its name: `d{o,}cker`, `$x`, `/bin/dock*`. */
const madeByShell = /(?:^|[;&|(`\n]|\b(?:do|then|else|if|while|until|exec|command|env|sudo|time|nohup|xargs)\s)\s*(?:\w+=\S*\s+)*[^\s;&|(=]*(?:\$|[*?]|\{(?=\S))/;

/** Whether Claude may run this command outside its sandbox because of these entries. Rather once too often: how Claude itself reads a command is not known. */
function mayStandOutside(taken: string[], command: string): boolean {
  if (taken.length > 0 && command.includes("$'")) return true;
  const bare = command.replace(/["'\\]/g, '');
  if (taken.length > 0 && madeByShell.test(bare)) return true;
  return taken.some((entry) => bare.includes(entry.replace(/^Bash\(/, '').split(/[\s:*]/)[0]!));
}

/** `isJudged`: the judge of `auto` looks at each call, so what comes here is what it does not decide. */
export function createAsks({ tell, folder, isFenced, takenOut, agreed = [], keeps, isJudged, isBare, onProject, helperNamed }: {
  tell(event: AgentEvent): void;
  /** What it runs stands behind a fence: then only what no fence holds is asked about, such as a tool server. */
  isFenced(): boolean;
  /** The commands that the person's settings of Claude take out of its fence. */
  takenOut(): Promise<string[]>;
  /** Where the chat works. */
  folder: string;
  /** Rules of this project that we keep ourselves. */
  agreed?: readonly string[];
  /** False while the agent may only read or plan: then such a rule has no say. */
  keeps(): boolean;
  isJudged(): boolean;
  /** Claude runs without what the project's folder brings. */
  isBare(): boolean;
  /** These rows go into the project's settings now. */
  onProject(rows: string[]): void;
  helperNamed(agentId: string | undefined): string | undefined;
}): Asks {
  const rules = new Set(agreed);
  const open = new Map<string, { answer(answer: Answer): void; drop(): void }>();

  /** Tells the question and waits, for as long as it takes. `take` refuses an answer that is none, and the question stays. */
  function wait<T>(askId: string, ask: Ask, signal: AbortSignal, take: (answer: Answer) => T, gone: T, itemId?: string): Promise<T> {
    if (signal.aborted) return Promise.resolve(gone);
    return new Promise((resolve) => {
      const end = (answer: Answer | null, result: T) => {
        if (!open.delete(askId)) return;
        signal.removeEventListener('abort', drop);
        tell({ type: 'ask-over', askId, answer });
        resolve(result);
      };
      const drop = () => end(null, gone);
      open.set(askId, { answer: (answer) => end(answer, take(answer)), drop });
      signal.addEventListener('abort', drop);
      tell({ type: 'ask', askId, ...(itemId && { itemId }), ask: visible(ask) });
    });
  }

  return {
    canUseTool(tool, input, asked) {
      const { signal, toolUseID } = asked;
      // The core asks about the command itself.
      if (bringsCommand(tool) && !isJudged()) return Promise.resolve({ behavior: 'allow' });
      // With the id of its call before its own, the row leads back to a place in the saved chat, see `cut.ts`.
      const askId = `${toolUseID}/${asked.requestId}`;
      const gone: PermissionResult = { behavior: 'deny', message: 'The turn was stopped before the person answered.', interrupt: true };
      if (tool === 'AskUserQuestion') {
        const ask = questionOf(input);
        return wait(askId, ask, signal, (answer) => questionAnswer(input, ask, answer), gone, toolUseID);
      }
      if (tool === 'ExitPlanMode') {
        const take = (answer: Answer): PermissionResult => {
          if (answer.kind !== 'plan') throw trouble('wrong-answer', 'This is not an answer to a plan');
          if (answer.agreed) return { behavior: 'allow' };
          return { behavior: 'deny', message: `The person wants the plan changed${answer.note ? `: ${answer.note}` : '.'}` };
        };
        return wait(askId, { kind: 'plan', text: asText(input.plan ?? '') }, signal, take, gone, toolUseID);
      }
      if (isFenced() && (tool === 'SandboxNetworkAccess' || actOf(tool, input).kind === 'fetch')) return Promise.resolve({ behavior: 'allow' });
      const ask = permissionOf(tool, input, asked, helperNamed(asked.agentID), { isBare: isBare(), folder });
      if (keeps() && ask.choices.some(({ id }) => isKept(id) && rules.has(id))) return Promise.resolve({ behavior: 'allow' });
      const choose = () => wait(askId, ask, signal, (answer) => {
        const said = permissionAnswer(ask, asked, answer);
        if (answer.kind === 'choice' && isKept(answer.choiceId)) rules.add(answer.choiceId);
        if (answer.kind === 'choice' && answer.choiceId === 'project') onProject(lastingOf(asked.suggestions).flatMap(spelled));
        return said;
      }, gone, toolUseID);
      // The type file does not have the first: it says that a rule asks, and the second that one does beside a reason of Claude's own.
      const isByRule = (asked as { decisionReasonType?: string }).decisionReasonType === 'rule' || asked.matchedAskRule !== undefined;
      if (!isFenced() || tool !== 'Bash' || isByRule) return choose();
      // All, as '', where Claude does not say in time.
      const late = new Promise<string[]>((resolve) => void setTimeout(resolve, 5_000, ['']).unref());
      return Promise.race([takenOut(), late]).then((taken) => (mayStandOutside(taken, asText(input.command)) ? choose() : { behavior: 'allow' }));
    },
    onElicitation(request, { requestId, signal }) {
      return wait<ElicitationResult>(requestId, formOf(request), signal, (answer) => formAnswer(request, answer), { action: 'cancel' });
    },
    answer(askId, answer) {
      const asked = open.get(askId);
      if (!asked) throw trouble('ask-gone', 'Nobody waits for this answer any more');
      asked.answer(answer);
    },
    forget: (choiceId) => void rules.delete(choiceId),
    isOpen: () => open.size > 0,
    drop() {
      for (const asked of [...open.values()]) asked.drop();
    },
  };
}
