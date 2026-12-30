import { useState } from 'react';
import { RulesSchema, type OwnRule, type Rule, type RuleWish } from '../../protocol/services.ts';
import { visible } from '../../protocol/visible.ts';
import { usePlace } from '../frame/place.ts';
import { tell } from '../list/way-back.ts';
import { act } from '../live/act.ts';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { useAsked } from '../live/use-asked.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Field } from '../parts/field.tsx';
import { Notice } from '../parts/notice.tsx';
import { ProjectMark, ProjectName } from '../parts/project-mark.tsx';
import { ProjectPicker } from '../list/project-picker.tsx';
import { facts, lowerFirst, moment, t, withMore } from '../words/words.ts';
import { useAgents } from './ask.ts';
import { AskedOfYou } from './asked.tsx';
import { Form, Leaf, Line, Part, useAttempt } from './pieces.tsx';

/** What was allowed for a project or for good, and the way back. Without any, nothing is said: most people never give one. */
export function LastingRules({ agent, label, isNamed }: { agent: string; label: string; /** Among those of other agents. */ isNamed?: boolean }) {
  const { value, again } = useAsked(RulesSchema, `/api/rules?agent=${encodeURIComponent(agent)}`);
  const { projects } = useLists();
  const { trouble, attempt } = useAttempt();
  /** The one to be taken back. Only an answer gives such a rule, so there is no way back from that here. */
  const [going, setGoing] = useState<Rule | null>(null);
  const rules = value?.rules ?? [];
  if (rules.length === 0) return null;
  const take = async ({ chatId, askId }: Rule) => {
    setGoing(null);
    if (await attempt(() => act({ type: 'rule-undo', chatId, askId }))) again();
  };
  const projectOf = (id: string) => projects.find((one) => one.id === id)?.name ?? '';
  return (
    <Part name={isNamed ? withMore(label, t('settings.agent.rules')) : t('settings.agent.rules')} note={rules.every(({ canUndo }) => !canUndo) && t('settings.agent.rulesTheirs', { agent: label })}>
      {rules.map((one) => (
        <Line
          key={`${one.chatId}/${one.askId}`} name={<code dir="ltr">{visible(one.rule)}</code>}
          note={facts(!one.allows && t('settings.agent.ruleRefused'), one.lasts === 'project' ? t('settings.agent.ruleProject', { project: projectOf(one.projectId) }) : t('ask.lasts.always'), moment(one.at))}
        >
          {one.canUndo && <Button label={t('settings.lose.ruleAgain')} onPress={() => setGoing(one)} />}
        </Line>
      ))}
      {trouble}
      <Dialog
        name={t('settings.lose.rule')} open={going !== null} onClose={() => setGoing(null)}
        answers={<><Button label={t('panel.no')} onPress={() => setGoing(null)} /><Button label={t('ask.undoRule')} onPress={() => take(going!)} /></>}
      >
        <p><code dir="ltr">{visible(going?.rule ?? '')}</code></p>
        <p>{t('settings.lose.ruleWhat')}</p>
      </Dialog>
    </Part>
  );
}

const where = '/api/rules';
/** It begins with the question, as an agent does; to allow for good is for a hand to choose. */
const empty: RuleWish = { of: 'command', how: 'ask', text: '', projectId: null };
const nameOf = ({ of, text }: Pick<OwnRule, 'of' | 'text'>): string => visible(of === 'command' ? `${text} …` : text);
const write = async (rule: RuleWish) => putAnswer(where, await ask(RulesSchema, where, { method: 'POST', body: rule }));

/** Rules the person writes, for all agents; below them what asked, and agent by agent what was allowed by answers. `at`: how a command begins that somebody comes with to allow it. */
export function RulesPage({ at }: { at?: string }) {
  const place = usePlace();
  const { value, error, again } = useAnswer(RulesSchema, where);
  const { projects } = useLists();
  const agents = useAgents().value?.agents ?? [];
  const [wish, setWish] = useState<RuleWish | null>(at ? { ...empty, how: 'allow', text: at, projectId: (place.view === 'settings' && place.project) || null } : null);
  const { trouble, attempt } = useAttempt();
  const remove = ({ id, of, how, text, projectId }: OwnRule) => attempt(async () => {
    putAnswer(where, await ask(RulesSchema, `${where}/${id}`, { method: 'DELETE' }));
    tell(() => t('desk.gone', { name: nameOf({ of, text }) }), async () => {
      const { own } = await ask(RulesSchema, where);
      // Another word on the same thing since: writing this one would take its place.
      if (own.some((one) => one.of === of && one.text === text && one.projectId === projectId)) throw new Error(t('settings.changedSince'));
      await write({ of, how, text, projectId });
    });
  });
  const given = new Set(value?.rules.map(({ adapter }) => adapter));
  return (
    <Leaf name={t('settings.rules.name')} note={t('settings.rules.note')}>
      <Part
        name={t('settings.rules.yours')} onAdd={() => setWish(empty)} none={value?.own.length === 0 && t('settings.rules.none')}
        form={wish && <NewRule wish={wish} onChange={setWish} onAdd={async () => { await write(wish); setWish(null); }} />}
      >
        {error && !value && <Notice level="trouble">{t('settings.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>}
        {value?.own.map((rule) => (
          <Line key={rule.id} name={<code dir="ltr">{nameOf(rule)}</code>} note={<>{t(`settings.rules.is.${rule.how}`)}{t('state.comma')}{rule.projectId === null ? lowerFirst(t('settings.allProjects')) : <ProjectName of={projects.find(({ id }) => id === rule.projectId) ?? { id: rule.projectId, name: '' }} />}</>}>
            <Button label={t('settings.env.removeIt')} onPress={async () => void (await remove(rule))} />
          </Line>
        ))}
        <p className="leaf-sum">{t('settings.rules.free')}</p>
        {trouble}
      </Part>
      <AskedOfYou nameOfAgent={(id) => agents.find((agent) => agent.id === id)?.label ?? id} />
      {agents.filter(({ id }) => given.has(id)).map(({ id, label }) => <LastingRules key={id} agent={id} label={label} isNamed />)}
    </Leaf>
  );
}

function NewRule({ wish, onChange, onAdd }: { wish: RuleWish; onChange: (wish: RuleWish | null) => void; onAdd: () => Promise<void> }) {
  const { projects } = useLists();
  const chosen = projects.find(({ id }) => id === wish.projectId);
  const set = (part: Partial<RuleWish>) => onChange({ ...wish, ...part });
  const isCommand = wish.of === 'command';
  return (
    <Form act={t('settings.rules.addIt')} off={!wish.text.trim()} onDo={onAdd} onLeave={() => onChange(null)}>
      <Line name={t('settings.rules.for')}>
        <Choice name={t('settings.rules.for')} value={wish.of} options={(['command', 'file'] as const).map((of) => ({ value: of, label: t(`settings.rules.of.${of}`) }))} onChange={(of) => set({ of })} />
      </Line>
      <Field look="row" label={t(isCommand ? 'settings.rules.begins' : 'settings.rules.place')} note={t(isCommand ? 'settings.rules.beginsNote' : 'settings.rules.placeNote')} value={wish.text} onChange={(text) => set({ text })} />
      <Line name={t('settings.rules.decision')}>
        <Choice name={t('settings.rules.decision')} value={wish.how} options={(['allow', 'ask', 'refuse'] as const).map((how) => ({ value: how, label: t(`settings.rules.how.${how}`) }))} onChange={(how) => set({ how })} />
      </Line>
      <Line name={t('settings.scope')}>
        <ProjectPicker
          button={<Button opens icon={chosen && <ProjectMark of={chosen} />} label={chosen?.name ?? t('settings.allProjects')} hint={t('settings.scope')} />}
          value={wish.projectId} first={[{ label: t('settings.allProjects'), on: wish.projectId === null, onPress: () => set({ projectId: null }) }]} onPick={(projectId) => set({ projectId })}
        />
      </Line>
    </Form>
  );
}
