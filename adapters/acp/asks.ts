import path from 'node:path';

import type { CreateElicitationRequest, CreateElicitationResponse, RequestPermissionRequest, RequestPermissionResponse } from '@agentclientprotocol/sdk';

import type { Act, Answer, Ask } from '../../protocol/events.ts';
import { placesIn } from '../closed.ts';
import { keptFor } from '../kept.ts';
import { withoutShown } from '../planned.ts';
import { textNames } from './acts.ts';
import { fieldsOf, trouble, type Fields, type Profile } from './profile.ts';

/** What an agent asks, as a person sees it, and what is sent back. `null` as an answer withdraws the question. */
export interface Question<Reply> {
  ask: Ask;
  reply(answer: Answer | null): Reply;
}

const textOf = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));
export const allows = (kind: string) => kind.startsWith('allow');

/** `call`: everything known about the call it is about, null when the agent named only an id nobody has heard of. */
export function permissionOf(
  request: RequestPermissionRequest,
  known: { act: Act; input: Fields } | null,
  where: { folders: readonly string[]; helper?: string },
  profile: Profile,
): Question<RequestPermissionResponse> & { yes: string | undefined; kept: string | undefined } {
  const act = known?.act ?? { kind: 'other' as const, name: request.toolCall.name ?? request.toolCall.title ?? request.toolCall.toolCallId, input: {} };
  const input = known?.input ?? {};
  const wide = Object.entries(input).filter(([name, value]) => profile.widens.includes(name) && value !== false && value !== '' && value !== 'false');
  const rest = Object.entries(withoutShown(act, input, textNames)).filter(([name, value]) => !wide.some(([other]) => other === name) && value !== undefined);
  const outside = placesOf(act).filter((place) => !where.folders.some((folder) => isWithin(folder, path.resolve(where.folders[0]!, place))));
  const verdict = fieldsOf(fieldsOf(request._meta ?? request.toolCall._meta).antigravity).autoReview;
  const isEmpty = !Object.keys(input).length;
  const fields = [
    ...wide.map(([name, value]) => ({ name, value: textOf(value) })),
    ...outside.map((value) => ({ name: 'outside the project', value })),
    ...(verdict === undefined ? [] : [{ name: 'autoReview', value: textOf(verdict) }]),
    ...rest.map(([name, value]) => ({ name, value: textOf(value) })),
    ...(isEmpty ? [{ name: 'unknown', value: `${profile.label} did not say what this call does.` }] : []),
  ];
  const reason = profile.reason ? input[profile.reason] : undefined;
  // An "always" of the agent is a rule of its own, and the protocol has no field in which it would say which one.
  const once = request.options.filter(({ kind }) => !kind.endsWith('_always'));
  const yes = once.find(({ kind }) => allows(kind))?.optionId;
  const kept = yes === undefined || !known || profile.onlyPerson ? null : keptFor(act, input, { folder: where.folders[0]!, extra: wide, reason: profile.reason });
  return {
    ask: {
      kind: 'permission', act, fields,
      ...(typeof reason === 'string' && reason && { reason }),
      choices: [...once.map(({ optionId, kind }) => ({ id: optionId, allows: allows(kind), lasts: 'once' as const })), ...(kept ? [kept] : [])],
      ...(where.helper !== undefined && { helper: where.helper }),
    },
    yes,
    kept: kept?.id,
    reply(answer) {
      if (!answer) return { outcome: { outcome: 'cancelled' } };
      if (answer.kind === 'choice' && kept && answer.choiceId === kept.id) return { outcome: { outcome: 'selected', optionId: yes! } };
      if (answer.kind !== 'choice' || !once.some((one) => one.optionId === answer.choiceId)) throw trouble('bad-answer', 'This is none of the answers offered');
      return { outcome: { outcome: 'selected', optionId: answer.choiceId } };
    },
  };
}

function placesOf(act: Act): string[] {
  if (act.kind === 'read') return [act.path];
  if (act.kind === 'change') return act.files.flatMap(placesIn);
  return act.kind === 'run' && act.folder ? [act.folder] : [];
}

export function isWithin(folder: string, place: string): boolean {
  const way = path.relative(folder, place);
  return way === '' || (way !== '..' && !way.startsWith(`..${path.sep}`) && !path.isAbsolute(way));
}

type Asked = Extract<Ask, { kind: 'question' }>['questions'][number];

/**
 * A form or an address the agent wants a person to see; it does not say for which tool server. `mayBeEmpty`: passed over it is accepted with
 * nothing filled in. Null: a kind nobody knows.
 */
export function questionOf(request: CreateElicitationRequest, server: string, mayBeEmpty = false): Question<CreateElicitationResponse> | null {
  if (request.mode === 'url') {
    return {
      ask: { kind: 'form', server, text: request.message, address: String((request as Fields).url) },
      reply(answer) {
        if (!answer) return { action: 'cancel' };
        if (answer.kind !== 'form') throw trouble('bad-answer', 'This is a page to open, not a question');
        return { action: answer.sent ? 'accept' : 'decline' };
      },
    };
  }
  if (request.mode !== 'form') return null;
  const properties = Object.entries(fieldsOf(fieldsOf((request as Fields).requestedSchema).properties)).map(([id, value]) => ({ id, field: fieldsOf(value) }));
  const options = (field: Fields): Asked['options'] => {
    const items = fieldsOf(field.items);
    const titled = field.oneOf ?? items.anyOf;
    if (Array.isArray(titled)) {
      return titled.map(fieldsOf).map((one) => ({ id: String(one.const), label: String(one.title ?? one.const), ...(typeof one.description === 'string' && { note: one.description }) }));
    }
    const plain = field.enum ?? items.enum;
    if (Array.isArray(plain)) return plain.map((one) => ({ id: String(one), label: String(one) }));
    return field.type === 'boolean' ? [{ id: 'true', label: 'Yes' }, { id: 'false', label: 'No' }] : [];
  };
  // A list with a field beside it for words of one's own is one question.
  const own = new Map(properties.flatMap(({ id, field }) => (options(field).length && properties.some((one) => one.id === `${id}_custom`) ? [[`${id}_custom`, id]] : [])));
  const shown = properties.filter(({ id }) => !own.has(id));
  const questions = shown.map(({ id, field }): Asked => {
    const choices = options(field);
    return {
      id, text: String(field.description ?? field.title ?? id), ...(field.description && field.title ? { label: String(field.title) } : {}),
      options: choices, many: field.type === 'array', free: !choices.length || own.has(`${id}_custom`),
    };
  });
  const [first] = questions;
  if (!first) questions.push({ id: '', text: request.message, options: [{ id: 'true', label: 'Yes' }, { id: 'false', label: 'No' }], many: false, free: false });
  // "Questions" is a heading, not something that is asked.
  else if (request.message && request.message !== 'Questions' && request.message !== first.text) first.text = `${request.message}\n${first.text}`;

  return {
    ask: { kind: 'question', questions },
    reply(answer) {
      if (!answer) return { action: 'cancel' };
      if (answer.kind !== 'replies') throw trouble('bad-answer', 'This question needs replies');
      if (!first) return answer.replies['']?.options[0] === 'true' ? { action: 'accept', content: {} } : { action: 'decline' };
      const content: Record<string, string | number | boolean | string[]> = {};
      for (const { id, field } of shown) {
        const reply = answer.replies[id];
        const text = reply?.text?.trim();
        const [chosen] = reply?.options ?? [];
        if (field.type === 'array' && reply?.options.length) content[id] = reply.options;
        else if (field.type === 'boolean' && chosen !== undefined) content[id] = chosen === 'true';
        else if (chosen !== undefined) content[id] = chosen;
        if (!text) continue;
        if (own.has(`${id}_custom`)) content[`${id}_custom`] = text;
        else if (field.type === 'number' || field.type === 'integer') {
          if (!Number.isFinite(Number(text)) || (field.type === 'integer' && !Number.isInteger(Number(text)))) throw trouble('bad-answer', `"${text}" is not a number`);
          content[id] = Number(text);
        } else if (chosen === undefined) content[id] = text;
      }
      return Object.keys(content).length || mayBeEmpty ? { action: 'accept', content } : { action: 'decline' };
    },
  };
}
