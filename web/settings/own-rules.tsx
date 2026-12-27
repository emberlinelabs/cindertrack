import { ArrowUp, X } from 'lucide-react';
import { useState } from 'react';
import type { z } from 'zod';
import { OwnRulesSchema, ruleEffects, type OwnRules, type OwnRuleWishSchema, type RuleEffect } from '../../protocol/agent-own.ts';
import type { Agent } from '../../protocol/services.ts';
import { visible } from '../../protocol/visible.ts';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Field } from '../parts/field.tsx';
import { Notice } from '../parts/notice.tsx';
import { said, t } from '../words/words.ts';
import { useShort } from './desk/ask.ts';
import { Line, Part, ScopeMenu, useAttempt, useScope } from './pieces.tsx';

type Place = OwnRules['places'][number];
type Act = z.infer<typeof OwnRuleWishSchema>['act'];
/** What our own rules call it. */
const how = { deny: 'refuse', ask: 'ask', allow: 'allow' } as const;

/** Permission rules in the agent's own files, for the person or for the project one looks at. */
export function OwnRulesPart({ agent: { id, label } }: { agent: Agent }) {
  const [project] = useScope();
  const way = `/api/agent-files/rules?${new URLSearchParams({ agent: id, ...(project !== null && { project }) })}`;
  const { value } = useAnswer(OwnRulesSchema, way);
  const places = value?.places.filter(({ side }) => side === (project === null ? 'person' : 'project')) ?? [];
  if (places.length === 0) return null;
  return places.map((place, index) => (
    <RulesIn
      key={place.file} place={place} name={t('settings.ownRules.name', { agent: label })} isFirst={index === 0}
      onAct={async (act) => putAnswer(way, await ask(OwnRulesSchema, '/api/agent-files/rules', { method: 'POST', body: { project, agent: id, side: place.side, place: place.place, version: place.version, act } }))}
    />
  ));
}

function RulesIn({ place: { file, rows, isOrdered, trouble: broken }, name, isFirst, onAct }: { place: Place; name: string; isFirst: boolean; onAct: (act: Act) => Promise<void> }) {
  const { trouble, attempt } = useAttempt();
  const short = useShort();
  const [effect, setEffect] = useState<RuleEffect>('ask');
  const [what, setWhat] = useState('');
  const [on, setOn] = useState('');
  const add = async () => {
    if (!what.trim() || !(await attempt(() => onAct({ do: 'add', rule: { effect, what: what.trim(), on: isOrdered ? on.trim() || '*' : null } })))) return;
    setWhat('');
    setOn('');
  };
  return (
    <Part name={name} note={<code dir="ltr">{short(file)}</code>} aside={isFirst && <ScopeMenu />}>
      {broken !== null ? <Notice level="trouble">{said(broken)}</Notice> : (
        <>
          {rows.length === 0 && <p className="leaf-words">{t('settings.rules.none')}</p>}
          {rows.map(({ effect: its, what: rule, on: resource }, index) => {
            const words = visible(resource === null ? rule : `${rule} ${resource}`);
            return (
              <Line key={`${index} ${words}`} name={<code dir="ltr">{words}</code>} note={its === null ? t('settings.ownRules.unknown') : t(`settings.rules.is.${how[its]}`)}>
                {isOrdered && index > 0 && <Button icon={ArrowUp} hint={t('settings.ownRules.up', { rule: words })} onPress={async () => void (await attempt(() => onAct({ do: 'up', index })))} />}
                <Button icon={X} hint={t('settings.ownRules.drop', { rule: words })} onPress={async () => void (await attempt(() => onAct({ do: 'drop', index })))} />
              </Line>
            );
          })}
          <form className="leaf-text rule-form" onSubmit={(event) => { event.preventDefault(); void add(); }}>
            <Field label={t(isOrdered ? 'settings.ownRules.action' : 'settings.ownRules.rule')} value={what} onChange={setWhat} />
            {isOrdered && <Field label={t('settings.ownRules.resource')} value={on} onChange={setOn} />}
            <Choice name={t('settings.rules.name')} value={effect} options={ruleEffects.toReversed().map((one) => ({ value: one, label: t(`settings.rules.how.${how[one]}`) }))} onChange={setEffect} />
            <Button label={t('settings.rules.addIt')} off={!what.trim()} onPress={add} />
            <input type="submit" hidden />
          </form>
          {trouble}
          <p className="leaf-sum">{t(isOrdered ? 'settings.ownRules.ordered' : 'settings.rules.note')}</p>
        </>
      )}
    </Part>
  );
}
