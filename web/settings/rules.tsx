import { useState } from 'react';
import { RulesSchema, type OwnRule, type RuleWish } from '../../protocol/services.ts';
import { visible } from '../../protocol/visible.ts';
import { usePlace } from '../frame/place.ts';
import { act } from '../live/act.ts';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { useAsked } from '../live/use-asked.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Field } from '../parts/field.tsx';
import { Notice } from '../parts/notice.tsx';
import { ProjectMark, ProjectName } from '../parts/project-mark.tsx';
import { ProjectPicker } from '../list/project-picker.tsx';
import { facts, lowerFirst, moment, t, withMore } from '../words/words.ts';
import { useAgents } from './ask.ts';
import { AskedOfYou } from './asked.tsx';
import { Leaf, Line, Part, useAttempt } from './pieces.tsx';

/** What was allowed for a project or for good, and the way back. Without any, nothing is said: most people never give one. */
export function LastingRules({ agent, label, isNamed }: { agent: string; label: string; /** Among those of other agents. */ isNamed?: boolean }) {
  const { value, again } = useAsked(RulesSchema, `/api/rules?agent=${encodeURIComponent(agent)}`);
  const { projects } = useLists();
  const { trouble, attempt } = useAttempt();
  const rules = value?.rules ?? [];
  if (rules.length === 0) return null;
  const projectOf = (id: string) => projects.find((one) => one.id === id)?.name ?? '';
  return (
    <Part name={isNamed ? withMore(label, t('settings.agent.rules')) : t('settings.agent.rules')} note={rules.every(({ canUndo }) => !canUndo) && t('settings.agent.rulesTheirs', { agent: label })}>
      {trouble}
      {rules.map(({ chatId, askId, allows, lasts, rule, projectId, at, canUndo }) => (
        <Line
          key={`${chatId}/${askId}`} name={<code dir="ltr">{visible(rule)}</code>}
          note={facts(!allows && t('settings.agent.ruleRefused'), lasts === 'project' ? t('settings.agent.ruleProject', { project: projectOf(projectId) }) : t('ask.lasts.always'), moment(at))}
        >
          {canUndo && <Button label={t('ask.undoRule')} onPress={async () => { if (await attempt(() => act({ type: 'rule-undo', chatId, askId }))) again(); }} />}
        </Line>
      ))}
    </Part>
  );
}

const where = '/api/rules';
const empty: RuleWish = { of: 'command', how: 'allow', text: '', projectId: null };

/** Rules the person writes, for all agents; below them, agent by agent, what they allowed by answers. `at`: how a command begins that somebody comes with, to be looked at and added. */
export function RulesPage({ at }: { at?: string }) {
  const place = usePlace();
  const { value, error, again } = useAnswer(RulesSchema, where);
  const { projects } = useLists();
  const agents = useAgents().value?.agents ?? [];
  const [wish, setWish] = useState<RuleWish>({ ...empty, ...(at && { text: at, projectId: (place.view === 'settings' && place.project) || null }) });
  const { trouble, attempt } = useAttempt();
  const send = (address: string, method: 'POST' | 'DELETE', body?: RuleWish) => attempt(async () => putAnswer(where, await ask(RulesSchema, address, { method, body })));
  const projectOf = (id: string | null) => projects.find((one) => one.id === id);
  const chosen = projectOf(wish.projectId);
  const add = async () => { if (wish.text.trim() && (await send(where, 'POST', wish))) setWish({ ...wish, text: '' }); };
  const isCommand = wish.of === 'command';
  const given = new Set(value?.rules.map(({ adapter }) => adapter));
  return (
    <Leaf name={t('settings.rules.name')} note={t('settings.rules.note')}>
      <Part name={t('settings.rules.yours')}>
        {error && !value && <Notice level="trouble">{t('settings.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>}
        {value?.own.length === 0 && <p className="leaf-words">{t('settings.rules.none')}</p>}
        {value?.own.map(({ id, of, text, how, projectId }: OwnRule) => (
          <Line key={id} name={<code dir="ltr">{visible(of === 'command' ? `${text} …` : text)}</code>} note={<>{t(`settings.rules.is.${how}`)}{t('state.comma')}{projectId === null ? lowerFirst(t('settings.allProjects')) : <ProjectName of={projectOf(projectId) ?? { id: projectId, name: '' }} />}</>}>
            <Button label={t('settings.env.removeIt')} onPress={async () => void (await send(`${where}/${id}`, 'DELETE'))} />
          </Line>
        ))}
      </Part>
      <Part name={t('settings.rules.add')}>
        <form className="leaf-text rule-form" onSubmit={(event) => { event.preventDefault(); void add(); }}>
          <Choice name={t('settings.rules.for')} value={wish.of} options={(['command', 'file'] as const).map((of) => ({ value: of, label: t(`settings.rules.of.${of}`) }))} onChange={(of) => setWish({ ...wish, of })} />
          <Field label={t(isCommand ? 'settings.rules.begins' : 'settings.rules.place')} value={wish.text} onChange={(text) => setWish({ ...wish, text })} />
          <small>{t(isCommand ? 'settings.rules.beginsNote' : 'settings.rules.placeNote')}</small>
          <div>
            <Choice name={t('settings.rules.name')} value={wish.how} options={(['allow', 'ask', 'refuse'] as const).map((how) => ({ value: how, label: t(`settings.rules.how.${how}`) }))} onChange={(how) => setWish({ ...wish, how })} />
            <ProjectPicker
              button={<Button opens icon={chosen && <ProjectMark of={chosen} />} label={chosen?.name ?? t('settings.allProjects')} hint={t('settings.scope')} />}
              value={wish.projectId} first={[{ label: t('settings.allProjects'), on: wish.projectId === null, onPress: () => setWish({ ...wish, projectId: null }) }]} onPick={(projectId) => setWish({ ...wish, projectId })}
            />
          </div>
          <Button label={t('settings.rules.addIt')} off={!wish.text.trim()} onPress={add} />
          <input type="submit" hidden />
        </form>
        {trouble}
        <p className="leaf-sum">{t('settings.rules.free')}</p>
      </Part>
      {agents.filter(({ id }) => given.has(id)).map(({ id, label }) => <LastingRules key={id} agent={id} label={label} isNamed />)}
      <AskedOfYou nameOfAgent={(id) => agents.find((agent) => agent.id === id)?.label ?? id} />
    </Leaf>
  );
}
