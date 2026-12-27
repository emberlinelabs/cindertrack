import { stripVTControlCharacters } from 'node:util';

import type { SessionUpdate } from '@agentclientprotocol/sdk';

import { cut } from '../acp/acts.ts';
import { fieldsOf, type Fields } from '../acp/profile.ts';
import type { Card, Matches, Rule } from './card.ts';

/** What a line of the program says, by the rules of its card. Rows and acts are told as the updates that `acp/events.ts` knows. */

export type Heard =
  | { type: 'update'; update: SessionUpdate }
  | { type: 'identity'; session: string; model?: string }
  | { type: 'used'; input: number; output: number; cacheRead: number; cacheWritten: number }
  | { type: 'said'; level: 'info' | 'warning'; text: string }
  | { type: 'over'; failed: boolean; error?: string };

const longestInput = 64 * 1024;

export function valueAt(from: unknown, way: string): unknown {
  let value = from;
  for (const part of way.split('.')) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, part)) return undefined;
    value = (value as Fields)[part];
  }
  return value;
}

const fits = (from: unknown, matches: Matches): boolean => Object.entries(matches).every(([way, wanted]) => {
  const value = valueAt(from, way);
  if (Array.isArray(wanted)) return wanted.some((one) => one === value);
  if (wanted !== null && typeof wanted === 'object') return (value !== undefined && value !== null) === wanted.there;
  return value === wanted;
});

/** A text, a list of texts or of parts with one, or anything else as JSON. */
export function textOf(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map((one) => textOf(typeof fieldsOf(one).text === 'string' ? fieldsOf(one).text : one)).join('\n');
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/** What a call was given: fields, or JSON with them in a text. */
function inputOf(value: unknown): Fields {
  if (typeof value !== 'string') return fieldsOf(value);
  try {
    const read: unknown = JSON.parse(value);
    if (read !== null && typeof read === 'object' && !Array.isArray(read)) return read as Fields;
  } catch { /* it is a text */ }
  return value ? { text: value } : {};
}

const countOf = (from: unknown, way: string | undefined) => {
  const value = way === undefined ? 0 : valueAt(from, way);
  return typeof value === 'number' && value > 0 ? value : 0;
};

/** `next` gives a sign that was never used before: a text that is whole is a row of its own. */
export function readLine(line: object, card: Pick<Card, 'rules' | 'kindOf' | 'label'>, next: () => string): Heard[] {
  const rules = card.rules.filter((rule) => fits(line, rule.when));
  if (rules.length === 0) return [unknown(line, card, next())];
  const heard: Heard[] = [];
  for (const way of new Set(rules.map((rule) => rule.each))) {
    const some = rules.filter((rule) => rule.each === way);
    const found = way === undefined ? line : valueAt(line, way);
    for (const member of way === undefined || !Array.isArray(found) ? (found === undefined || found === null ? [] : [found]) : found) {
      const mine = some.filter((rule) => fits(member, rule.is));
      if (mine.length === 0 && way !== undefined) heard.push(unknown(member, card, next()));
      for (const rule of mine) heard.push(...follow(rule, line, member, card, next));
    }
  }
  return heard;
}

/** Shown as an act with its name and all it says. */
function unknown(value: unknown, card: Pick<Card, 'kindOf' | 'label'>, sign: string): Heard {
  const name = valueAt(value, card.kindOf);
  const written = JSON.stringify(value);
  const input = written.length > longestInput ? { text: cut(written, longestInput).text } : fieldsOf(value);
  return { type: 'update', update: strange(typeof name === 'string' && name ? name : card.label, input, sign) };
}

/** `move` is a kind the app has no act for, so it stays what it is whatever its name. */
export const strange = (name: string, input: Fields, sign: string): SessionUpdate =>
  ({ sessionUpdate: 'tool_call', toolCallId: `strange-${sign}`, title: name, name, kind: 'move', rawInput: input, status: 'completed' }) as SessionUpdate;

function follow(rule: Rule, line: object, from: unknown, card: Pick<Card, 'kindOf' | 'label'>, next: () => string): Heard[] {
  const parent = rule.parent === undefined ? undefined : valueAt(line, rule.parent);
  const meta = typeof parent === 'string' && parent ? { _meta: { parent } } : {};
  const told = (update: object): Heard[] => [{ type: 'update', update: { ...update, ...meta } as SessionUpdate }];
  switch (rule.then) {
    case 'words':
    case 'thought': {
      const text = stripVTControlCharacters(textOf(valueAt(from, rule.text)));
      const sessionUpdate = rule.then === 'words' ? 'agent_message_chunk' : 'agent_thought_chunk';
      return text ? told({ sessionUpdate, content: { type: 'text', text }, ...(!rule.grows && { messageId: next() }) }) : [];
    }
    case 'act': {
      const [id, name] = [valueAt(from, rule.id), valueAt(from, rule.name)];
      if (typeof id !== 'string' || typeof name !== 'string') return [unknown(from, card, next())];
      return told({ sessionUpdate: 'tool_call', toolCallId: id, title: name, name, rawInput: inputOf(rule.input === undefined ? undefined : valueAt(from, rule.input)), status: 'in_progress' });
    }
    case 'act-over': {
      const id = valueAt(from, rule.id);
      if (typeof id !== 'string') return [unknown(from, card, next())];
      const text = stripVTControlCharacters(textOf(rule.output === undefined ? undefined : valueAt(from, rule.output)));
      const status = rule.failed && fits(from, rule.failed) ? 'failed' : 'completed';
      return told({ sessionUpdate: 'tool_call_update', toolCallId: id, status, ...(text && { content: [{ type: 'content', content: { type: 'text', text } }] }) });
    }
    case 'used': {
      const used = { input: countOf(from, rule.input), output: countOf(from, rule.output), cacheRead: countOf(from, rule.cacheRead), cacheWritten: countOf(from, rule.cacheWritten) };
      return Object.values(used).some(Boolean) ? [{ type: 'used', ...used }] : [];
    }
    case 'identity': {
      const session = valueAt(from, rule.session);
      const model = rule.model === undefined ? undefined : valueAt(from, rule.model);
      return typeof session === 'string' && session ? [{ type: 'identity', session, ...(typeof model === 'string' && { model }) }] : [];
    }
    case 'said': {
      const text = textOf(valueAt(from, rule.text));
      return text ? [{ type: 'said', level: rule.level, text }] : [];
    }
    case 'over': {
      const error = rule.error === undefined ? '' : textOf(valueAt(from, rule.error));
      return [{ type: 'over', failed: rule.failed !== undefined && fits(from, rule.failed), ...(error && { error }) }];
    }
    case 'nothing':
      return [];
  }
}
