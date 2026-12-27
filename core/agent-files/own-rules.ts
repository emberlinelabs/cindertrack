import { createHash } from 'node:crypto';
import type { z } from 'zod';

import type { Json, RulePlace } from '../../adapters/places.ts';
import { isFields } from '../../adapters/server-forms.ts';
import { hides } from '../../protocol/agent-files.ts';
import { ruleEffects, type OwnRules, type OwnRuleWishSchema, type RuleEffect } from '../../protocol/agent-own.ts';
import { Refusal } from '../refusal.ts';
import { openSettings, saveSettings, type Desk } from './desk.ts';
import { changed } from './disk.ts';
import { partOf } from './places.ts';
import { put, valueAt } from './settings-text.ts';

/** Permission rules in an agent's own files, in its own words. What we do not know stays as it is: it is shown, moved and taken away whole. */

const versionOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex').slice(0, 32);
const isEffect = (value: unknown): value is RuleEffect => ruleEffects.includes(value as RuleEffect);

interface Row {
  way: (string | number)[];
  shown: OwnRules['places'][number]['rows'][number];
}

/** In the order they are looked at: three lists have none of their own, so what refuses comes first. */
function rowsIn(place: RulePlace, value: unknown): Row[] {
  const raw = (row: unknown) => JSON.stringify(row) ?? '';
  if (place.kind === 'lists')
    return ruleEffects.flatMap((effect) => {
      const list = valueAt(value, [...place.at, effect]);
      return (Array.isArray(list) ? list : []).map((row: unknown, index): Row => ({ way: [...place.at, effect, index], shown: { effect, what: typeof row === 'string' ? row : raw(row), on: null } }));
    });
  const list = valueAt(value, place.at);
  return (Array.isArray(list) ? list : []).map((row: unknown, index): Row => {
    const isKnown = isFields(row) && typeof row.action === 'string' && typeof row.resource === 'string' && isEffect(row.effect);
    return { way: [...place.at, index], shown: isKnown ? { effect: row.effect as RuleEffect, what: row.action as string, on: row.resource as string } : { effect: null, what: raw(row), on: null } };
  });
}

/** What stands there is no list, so nothing is written into it. */
const isStrange = (place: RulePlace, value: unknown): boolean =>
  (place.kind === 'lists' ? ruleEffects.map((effect) => [...place.at, effect]) : [place.at]).some((way) => { const there = valueAt(value, way); return there !== undefined && !Array.isArray(there); });
const strange = () => new Refusal(409, 'broken-file', 'This file cannot be read.');

export function listOwnRules(desk: Desk, agent: string): OwnRules {
  return {
    places: desk.look.parts.filter((part) => part.agent.id === agent).flatMap(({ side, at }) => (at.rules ?? []).map((place, index): OwnRules['places'][number] => {
      const about = { side, place: index, file: place.file, isOrdered: place.kind === 'ordered' };
      try {
        const { value } = openSettings(desk, place);
        if (isStrange(place, value)) throw strange();
        return { ...about, version: versionOf(valueAt(value, place.at)), rows: rowsIn(place, value).map(({ shown }) => shown), trouble: null };
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        return { ...about, version: '', rows: [], trouble: error.text };
      }
    })),
  };
}

export function changeOwnRules(desk: Desk, { agent, side, place: index, version, act }: z.infer<typeof OwnRuleWishSchema>): void {
  const place = partOf(desk.look, agent, side).at.rules?.[index];
  if (!place) throw new Refusal(409, 'cannot', 'This agent has no such setting.');
  const settings = openSettings(desk, place);
  const { value } = settings;
  if (isStrange(place, value)) throw strange();
  if (versionOf(valueAt(value, place.at)) !== version) throw changed();
  const rows = rowsIn(place, value);
  const rowAt = (at: number) => rows[at] ?? (() => { throw changed(); })();
  saveSettings(desk, place, settings, (text) => {
    if (act.do === 'drop') return put(place.format, text, rowAt(act.index).way, undefined);
    if (act.do === 'up') {
      if (place.kind !== 'ordered' || act.index === 0) throw new Refusal(409, 'cannot', 'This agent has no such setting.');
      const [above, own] = [rowAt(act.index - 1).way, rowAt(act.index).way];
      const [aboveValue, ownValue] = [valueAt(value, above), valueAt(value, own)] as [Json, Json];
      return put(place.format, put(place.format, text, above, ownValue), own, aboveValue);
    }
    const { effect, what, on } = act.rule;
    const [rule, resource] = [what.trim(), on?.trim() || '*'];
    if (hides.test(rule) || hides.test(resource) || !(place.kind === 'lists' ? /^[A-Za-z_][\w*-]*(\(.+\))?$/ : /^[\w*?.-]+$/).test(rule)) throw new Refusal(400, 'not-understood', 'This is not how the agent writes a rule.');
    const way = place.kind === 'lists' ? [...place.at, effect] : place.at;
    const list = valueAt(value, way);
    const row: Json = place.kind === 'lists' ? rule : { action: rule, resource, effect };
    // The last one that fits counts in an ordered list: a new one goes behind the others.
    return Array.isArray(list) ? put(place.format, text, [...way, list.length], row) : put(place.format, text, way, [row]);
  });
}
