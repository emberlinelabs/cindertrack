import { ArrowUp, X } from 'lucide-react';
import { useState } from 'react';
import type { z } from 'zod';
import { hides } from '../../protocol/agent-files.ts';
import { OwnRulesSchema, ruleEffects, type OwnRules, type OwnRuleWishSchema, type RuleEffect } from '../../protocol/agent-own.ts';
import type { Agent } from '../../protocol/services.ts';
import { visible } from '../../protocol/visible.ts';
import { tell } from '../list/way-back.ts';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Field } from '../parts/field.tsx';
import { Notice } from '../parts/notice.tsx';
import { said, t } from '../words/words.ts';
import { inTurn } from './ask.ts';
import { useShort } from './desk/ask.ts';
import { Form, HoldsHere, Line, Part, ScopeMenu, useAttempt, useScope } from './pieces.tsx';

type Place = OwnRules['places'][number];
type Row = Place['rows'][number];
type Act = z.infer<typeof OwnRuleWishSchema>['act'];
const wordsOf = ({ what, on }: Row): string => visible(on === null ? what : `${what} ${on}`);
/** What our own rules call it. */
const how = { deny: 'refuse', ask: 'ask', allow: 'allow' } as const;

/** Permission rules in the agent's own files, for the person or for the project one looks at. */
export function OwnRulesPart({ agent: { id, label } }: { agent: Agent }) {
  const [project] = useScope();
  const way = `/api/agent-files/rules?${new URLSearchParams({ agent: id, ...(project !== null && { project }) })}`;
  const { value } = useAnswer(OwnRulesSchema, way);
  const places = value?.places.filter(({ side }) => side === (project === null ? 'person' : 'project')) ?? [];
  if (places.length === 0) return null;
  return places.map((place, index) => {
    const act = async (act: Act, { version } = place) => putAnswer(way, await ask(OwnRulesSchema, '/api/agent-files/rules', { method: 'POST', body: { project, agent: id, side: place.side, place: place.place, version, act } }));
    return (
      <RulesIn
        key={place.file} place={place} name={t('settings.ownRules.name', { agent: label })} isFirst={index === 0} onAct={act}
        // Into the file as it is by then: another rule may have gone or come back meanwhile.
        onBack={({ effect, what, on }) => inTurn(async () => {
          const now = (await ask(OwnRulesSchema, way)).places.find(({ side, place: at }) => side === place.side && at === place.place);
          if (!now?.rows.some((one) => one.effect === effect && one.what === what)) await act({ do: 'add', rule: { effect: effect!, what, on } }, now);
        })}
      />
    );
  });
}

/**
 * Whether the core would write this very rule again (`changeOwnRules`); one written by hand in another way could not be put back. Nor can one in a file where the order
 * counts: a new one goes behind the others there, and until it is back at its place it would win over them.
 */
const canAdd = ({ effect, what }: Row, isOrdered: boolean): boolean =>
  !isOrdered && effect !== null && what.length <= 2000 && !hides.test(what) && /^[A-Za-z_][\w*-]*(\(.+\))?$/.test(what) && !['true', 'false', 'null'].includes(what);

function RulesIn({ place: { file, rows, isOrdered, trouble: broken }, name, isFirst, onAct, onBack }: { place: Place; name: string; isFirst: boolean; onAct: (act: Act) => Promise<void>; onBack: (row: Row) => Promise<void> }) {
  const [project] = useScope();
  const { trouble, attempt } = useAttempt();
  const short = useShort();
  const [isAdding, setAdding] = useState(false);
  /** The one that would be gone for good, by its place. */
  const [going, setGoing] = useState<number | null>(null);
  const drop = async (index: number) => {
    setGoing(null);
    const row = rows[index]!;
    if ((await attempt(() => onAct({ do: 'drop', index }))) && canAdd(row, isOrdered)) tell(() => t('desk.gone', { name: wordsOf(row) }), () => onBack(row));
  };
  const [effect, setEffect] = useState<RuleEffect>('ask');
  const [what, setWhat] = useState('');
  const [on, setOn] = useState('');
  const leave = () => {
    setAdding(false);
    setWhat('');
    setOn('');
  };
  const add = async () => { await onAct({ do: 'add', rule: { effect, what: what.trim(), on: isOrdered ? on.trim() || '*' : null } }); leave(); };
  return (
    <Part
      name={name} note={<>{project !== null && <><HoldsHere project={project} />{t('state.comma')}</>}{t(isOrdered ? 'settings.ownRules.ordered' : 'settings.rules.note')}{t('state.comma')}<code dir="ltr">{short(file)}</code></>} aside={isFirst && <ScopeMenu />}
      onAdd={broken === null && (() => setAdding(true))} none={broken === null && rows.length === 0 && t('settings.rules.noneOwn')}
      form={isAdding && (
        <Form act={t('settings.rules.addIt')} off={!what.trim()} onDo={add} onLeave={leave}>
          <Field look="row" label={t(isOrdered ? 'settings.ownRules.action' : 'settings.ownRules.rule')} value={what} onChange={setWhat} />
          {isOrdered && <Field look="row" label={t('settings.ownRules.resource')} value={on} onChange={setOn} />}
          <Line name={t('settings.rules.decision')}>
            <Choice name={t('settings.rules.decision')} value={effect} options={ruleEffects.toReversed().map((one) => ({ value: one, label: t(`settings.rules.how.${how[one]}`) }))} onChange={setEffect} />
          </Line>
        </Form>
      )}
    >
      {broken !== null ? <Notice level="trouble">{said(broken)}</Notice> : (
        <>
          {rows.map((row, index) => {
            const words = wordsOf(row);
            return (
              <Line key={`${index} ${words}`} name={<code dir="ltr">{words}</code>} note={row.effect === null ? t('settings.ownRules.unknown') : t(`settings.rules.is.${how[row.effect]}`)}>
                {isOrdered && index > 0 && <Button icon={ArrowUp} hint={t('settings.ownRules.up', { rule: words })} onPress={async () => void (await attempt(() => onAct({ do: 'up', index })))} />}
                <Button icon={X} hint={t('settings.ownRules.drop', { rule: words })} onPress={() => (canAdd(row, isOrdered) ? drop(index) : setGoing(index))} />
              </Line>
            );
          })}
          <Dialog
            name={t('settings.lose.own')} open={going !== null} onClose={() => setGoing(null)}
            answers={<><Button label={t('panel.no')} onPress={() => setGoing(null)} /><Button label={t('settings.env.removeIt')} onPress={() => drop(going!)} /></>}
          >
            <p><code dir="ltr">{going !== null && rows[going] && wordsOf(rows[going])}</code></p>
            <p>{t('settings.lose.ownWhat')}</p>
          </Dialog>
          {trouble}
        </>
      )}
    </Part>
  );
}
