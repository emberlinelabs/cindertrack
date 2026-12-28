import { useEffect, useId, useState, type ReactNode } from 'react';
import { z } from 'zod';
import { AgentSchema, CardTriedSchema, installsHere, signsInHere, type Agent } from '../../protocol/services.ts';
import { glance } from '../chat/asked.ts';
import { effortWord } from '../chat/models.ts';
import { addressOf, go } from '../frame/place.ts';
import { BeginsAsSchema } from '../../protocol/begins-as.ts';
import { answersChanged, useAnswer } from '../live/answers.ts';
import { useGuest } from '../live/guest.ts';
import { ask } from '../live/ask.ts';
import { useKept } from '../frame/kept.ts';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Code } from '../parts/code.tsx';
import { Field } from '../parts/field.tsx';
import { Fold } from '../parts/fold.tsx';
import { Logo } from '../parts/logo.tsx';
import { Menu } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { Switch } from '../parts/switch.tsx';
import { useInstall, useSignIn } from '../start/agent-sign-in.tsx';
import { said, t } from '../words/words.ts';
import { useAgents } from './ask.ts';
import { CloudPart } from './cloud.tsx';
import { CreditsPart } from './credits.tsx';
import { EnvironmentPart } from './environment.tsx';
import { HabitsPart } from './habits.tsx';
import { LimitsPart } from './limits.tsx';
import { ModelsPart } from './models.tsx';
import { OwnRulesPart } from './own-rules.tsx';
import { Leaf, Line, Part, useAttempt } from './pieces.tsx';
import { LastingRules } from './rules.tsx';
import { VersionPart } from './versions.tsx';

const post = async (where: string, body?: unknown, method: 'POST' | 'DELETE' = 'POST') => {
  await ask(z.unknown(), where, { method, body });
  answersChanged(['agents']);
};

/** In words how it stands with an agent. */
function stateOf({ state, trouble, installed, signedIn, account, isFree, toDo, isMet }: Agent): string {
  if (state === 'looking') return t('settings.agent.looking');
  if (state === 'broken') return t('settings.agent.broken', { why: said(trouble ?? '') });
  if (!installed) return t('settings.agent.notInstalledLong');
  if (isMet === false) return t('settings.agent.untriedLong');
  if (signedIn === false) return t('settings.agent.notSignedInLong');
  if (signedIn === null) return t('settings.agent.unknown');
  if (isFree) return t('settings.agent.free', { command: toDo?.command ?? '' });
  return account ? t('settings.agent.signedInAs', { account }) : t('settings.agent.signedIn');
}

/** What the person has to do. To sign in and to install run here, when they press for it. */
function ToDo({ agent }: { agent: Agent }) {
  const { id, toDo } = agent;
  const { trouble, attempt } = useAttempt();
  const [signIn, install] = [useSignIn(agent), useInstall(agent)];
  const isNew = installsHere(agent);
  const here = signsInHere(agent) ? signIn : isNew ? install : null;
  return (
    <>
      {here?.terminal}
      <div className="agent-to-do">
        {toDo?.command && (!here || isNew) && <>{!here && <p>{t('settings.agent.toDo')}</p>}<Code text={toDo.command} /></>}
        <div>
          {here?.button}
          {toDo?.address && <a className="leaf-link" href={toDo.address} target="_blank" rel="noreferrer">{t('settings.agent.openPage')}</a>}
          <Button label={t('settings.agent.lookAgain')} onPress={async () => void (await attempt(() => post('/api/agents/look-again', { id })))} />
        </div>
        {trouble}
      </div>
    </>
  );
}

/** What to know before the first chat; what the maker of a card wrote stands as it was written, for it is none of our sentences. */
function Notices({ agent: { label, notices = [], isMet } }: { agent: Agent }) {
  // That nobody has tried it is said at the top until somebody has.
  const shown = notices.filter(({ code }) => code !== 'untried' || isMet !== false);
  if (shown.length === 0) return null;
  return (
    <Part name={t('settings.agent.before')}>
      <ul className="leaf-list">
        {shown.map(({ code, text }) => <li key={code}>{code === 'note' ? <bdi>{said(text)}</bdi> : t(`settings.agent.notice.${code}`, { agent: label })}</li>)}
      </ul>
    </Part>
  );
}

/** Nobody has started this one yet: it is there, and the person says when. */
function Meet({ agent: { id } }: { agent: Agent }) {
  const { trouble, attempt } = useAttempt();
  return (
    <div className="agent-to-do">
      <p>{t('settings.agent.meet')}</p>
      <div><Button label={t('settings.agent.try')} onPress={async () => void (await attempt(() => post('/api/agents/look-again', { id })))} /></div>
      {trouble}
    </div>
  );
}

type Start = Partial<{ model: string | null; effort: string | null; permission: Agent['start']['permission'] | null; fast: boolean | null; as: string | null }>;

/** As which profile, or agent of one's own, new chats begin. Nothing where there is none. */
function AsWhich({ agent: { id, label, chosen }, onKeep }: { agent: Agent; onKeep: (as: string | null) => unknown }) {
  const { value } = useAnswer(BeginsAsSchema, `/api/agent-files/as?${new URLSearchParams({ agent: id })}`);
  const now = chosen.all.as;
  if (!value || (value.all.length === 0 && now === undefined)) return null;
  const itself = t('frame.asItself', { agent: label });
  // One that is gone since can still be seen, and left.
  const names = [...new Set([...(now === undefined ? [] : [now]), ...value.all.map(({ name }) => name)])];
  return (
    <Line name={t('frame.as')}>
      <Menu button={<Button opens label={now ?? itself} />} items={[{ label: itself, on: now === undefined, onPress: () => onKeep(null) }, ...names.map((name) => ({ label: name, on: name === now, onPress: () => onKeep(name) }))]} find={names.length > 9} />
    </Line>
  );
}

/** What a new chat with this agent begins with. */
function Begins({ agent }: { agent: Agent }) {
  const { id, models, abilities, start, chosen } = agent;
  const { trouble, attempt } = useAttempt();
  const model = models.find((one) => one.id === start.model);
  const keep = (part: Start) => attempt(() => post(`/api/agents/${encodeURIComponent(id)}/start`, part));
  const itsOwn = t('box.ownModel');
  return (
    <Part name={t('settings.agent.start')}>
      {trouble}
      {models.length > 0 && (
        <Line name={t('settings.agent.model')}>
          <Menu
            button={<Button opens label={chosen.all.model ? (model?.label ?? chosen.all.model) : itsOwn} />}
            items={[{ label: itsOwn, on: !chosen.all.model, onPress: () => keep({ model: null, effort: null }) }, ...models.map((one) => ({ label: one.label, fact: one.note, on: one.id === chosen.all.model, onPress: () => keep({ model: one.id }) }))]}
            find={models.length > 9}
          />
        </Line>
      )}
      {model && model.efforts.length > 1 && (
        <Line name={t('settings.agent.effort')}>
          <Menu
            button={<Button opens label={chosen.all.effort ? effortWord(chosen.all.effort) : itsOwn} />}
            items={[{ label: itsOwn, on: !chosen.all.effort, onPress: () => keep({ effort: null }) }, ...model.efforts.map((effort) => ({ label: effortWord(effort), on: effort === chosen.all.effort, onPress: () => keep({ effort }) }))]}
          />
        </Line>
      )}
      <Line name={t('settings.agent.permission')}>
        <Menu button={<Button opens label={t(`box.permissions.${start.permission}`)} />} items={abilities.permissions.map((permission) => ({ label: t(`box.permissions.${permission}`), on: permission === start.permission, onPress: () => keep({ permission }) }))} />
      </Line>
      {abilities.beginsAs && <AsWhich agent={agent} onKeep={(as) => keep({ as })} />}
      {abilities.fence && !abilities.permissions.includes('fenced') && <p className="leaf-words">{t('settings.agent.fenceNeeds')} <code>sudo apt install bubblewrap</code></p>}
      {model?.fast && <div className="leaf-switch"><Switch label={t('settings.agent.fast')} hint={t('settings.agent.fastNote')} on={start.fast} onChange={(fast) => keep({ fast })} /></div>}
    </Part>
  );
}

export function AgentPage({ id }: { id: string }) {
  const guest = useGuest();
  const { value, error, again } = useAgents();
  const { trouble, attempt } = useAttempt();
  const agent = value?.agents.find((one) => one.id === id);
  useEffect(() => glance(''), []);
  if (!agent) {
    if (error) return <Leaf name={id}><Notice level="trouble">{t('settings.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice></Leaf>;
    return <Leaf name={id}><p>{t(value ? 'settings.nothingFound' : 'settings.loading')}</p></Leaf>;
  }
  const { label, own, state, installed, signedIn, isMet } = agent;
  const isReady = installed && signedIn !== false && state !== 'broken';
  // One that lacks something has its button beside what is to do, one that is not met yet has "Try".
  const lookAgain = isReady && isMet !== false && <Button label={t('box.lookAgain')} busy={agent.isAsked && t('settings.habits.checkupRuns')} onPress={() => post('/api/agents/look-again', { id })} />;
  return (
    <Leaf name={label} lead={<Logo of={id} />} aside={lookAgain} note={stateOf(agent)}>
      {state === 'slow' && <Notice level="info">{t('settings.agent.slow')}</Notice>}
      {state !== 'looking' && !isReady && <ToDo agent={agent} />}
      {isReady && isMet === false && <Meet agent={agent} />}
      {state !== 'looking' && <Notices agent={agent} />}
      {isReady && isMet !== false && state !== 'looking' && <Begins agent={agent} />}
      {isReady && agent.models.length > 0 && <ModelsPart key={`models-${id}`} agent={agent} />}
      {installed && <HabitsPart key={`habits-${id}`} agent={agent} />}
      {installed && <OwnRulesPart key={`rules-${id}`} agent={agent} />}
      {isReady && <CloudPart key={`cloud-${id}`} agent={agent} />}
      {isReady && <LimitsPart key={`limits-${id}`} agent={id} label={label} />}
      {isReady && <CreditsPart key={`credits-${id}`} agent={id} />}
      {installed && <>{!guest && <VersionPart id={id} />}<EnvironmentPart key={id} of={{ agent: id }} /></>}
      <LastingRules agent={id} label={label} />
      {own && (
        <Part name={t('settings.agent.command')}>
          <Code text={own.command} />
          <div className="leaf-acts"><Button label={t('settings.agent.forget')} onPress={async () => { if (await attempt(() => post(`/api/agents/${own.isCard ? 'cards' : 'own'}/${encodeURIComponent(own.name)}`, undefined, 'DELETE'))) go({ view: 'settings', page: 'add-agent' }, { replace: true }); }} /></div>
          {trouble}
        </Part>
      )}
    </Leaf>
  );
}

/** Short, as the core wants it for an id: "My Agent 2" becomes `my-agent-2`. */
export const shortName = (label: string): string =>
  label.normalize('NFD').replaceAll(/\p{M}/gu, '').replaceAll(/đ/gi, 'd').toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').replaceAll(/^-|-$/g, '').slice(0, 32).replace(/-$/, '');

/** By what a person adds one: its command line, if it speaks ACP, or a card that says how it speaks. */
type By = 'command' | 'card';

function ByCommand({ by }: { by: ReactNode }) {
  const [label, setLabel] = useState('');
  const [command, setCommand] = useState('');
  const [isTrying, setTrying] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const name = shortName(label);
  const isWrong = label.trim() !== '' && name === '';
  const isWhole = name !== '' && command.trim() !== '';
  async function add(): Promise<void> {
    if (!isWhole || isTrying) return;
    setTrying(true);
    setTrouble(null);
    try {
      const { agent } = await ask(z.object({ agent: AgentSchema }), '/api/agents/own', { method: 'POST', body: { name, label: label.trim(), command: command.trim() } });
      answersChanged(['agents']);
      go({ view: 'settings', page: `agent-${agent.id}` }, { replace: true });
    } catch (error) {
      setTrouble((error as Error).message);
      setTrying(false);
    }
  }
  return (
    <Part name={t('settings.agent.own')}>
      <form className="leaf-text" onSubmit={(event) => { event.preventDefault(); void add(); }}>
        {by}
        <p>{t('settings.agent.ownNote')}</p>
        <Field label={t('settings.agent.label')} value={label} onChange={setLabel} wrong={isWrong ? t('settings.agent.labelWrong') : undefined} />
        <Field label={t('settings.agent.command')} value={command} onChange={setCommand} />
        <small>{t('settings.agent.commandHint')}</small>
        {trouble && <Notice level="trouble">{t('settings.agent.notAdded', { why: trouble })}</Notice>}
        <Button label={t('settings.agent.tryAndKeep')} busy={isTrying && t('settings.agent.trying')} off={!isWhole} onPress={add} />
        {/* Enter in a field sends only a form that has a button to send with. */}
        <input type="submit" hidden />
      </form>
    </Part>
  );
}

/** What is wrong with a text that should be a card, before the core reads it. */
function cardIn(text: string): Record<string, unknown> | null {
  try {
    const read: unknown = JSON.parse(text);
    return read !== null && typeof read === 'object' && !Array.isArray(read) ? (read as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function ByCard({ by }: { by: ReactNode }) {
  const id = useId();
  const [text, setText] = useState('');
  const [isTrying, setTrying] = useState(false);
  const [trouble, setTrouble] = useState<string[]>([]);
  const card = cardIn(text);
  async function add(): Promise<void> {
    if (!card || isTrying) return;
    setTrying(true);
    setTrouble([]);
    try {
      const tried = await ask(CardTriedSchema, '/api/agents', { method: 'POST', body: { card, try: true } });
      if (tried.kept) {
        answersChanged(['agents']);
        return go({ view: 'settings', page: `agent-${tried.id}` }, { replace: true });
      }
      setTrouble([...tried.broken, ...tried.notes].map(said));
    } catch (error) {
      setTrouble((error as Error).message.split('\n'));
    }
    setTrying(false);
  }
  const isWrong = text.trim() !== '' && !card;
  return (
    <Part name={t('settings.agent.own')}>
      <form className="leaf-text" onSubmit={(event) => { event.preventDefault(); void add(); }}>
        {by}
        <p>{t('settings.agent.cardNote')}</p>
        <div className="leaf-area">
          <label htmlFor={id}>{t('settings.agent.card')}</label>
          <textarea id={id} value={text} rows={12} spellCheck={false} autoComplete="off" dir="ltr" aria-invalid={isWrong || undefined} aria-describedby={`${id}-hint`} onChange={(event) => setText(event.target.value)} />
          <small id={`${id}-hint`}>{t(isWrong ? 'settings.agent.cardWrong' : 'settings.agent.cardHint')}</small>
        </div>
        {trouble.length > 0 && <Notice level="trouble" name={t('settings.agent.cardNot')}>{trouble.map((line, index) => <span className="leaf-said" key={index}><bdi>{line}</bdi></span>)}</Notice>}
        <Button label={t('settings.agent.tryAndKeep')} busy={isTrying && t('settings.agent.trying')} off={!card} onPress={add} />
      </form>
    </Part>
  );
}

function OwnAgent() {
  const [way, setWay] = useState<By>('command');
  const by = <Choice name={t('settings.agent.by')} value={way} onChange={setWay} options={[{ value: 'command', label: t('settings.agent.byCommand') }, { value: 'card', label: t('settings.agent.byCard') }]} />;
  return way === 'command' ? <ByCommand by={by} /> : <ByCard by={by} />;
}

const Known = ({ agent: { id, label, state } }: { agent: Agent }) => (
  <Line lead={<Logo of={id} />} name={label} note={t(state === 'looking' ? 'settings.agent.looking' : 'settings.agent.notInstalled')}>
    <a className="leaf-link" href={addressOf({ view: 'settings', page: `agent-${id}` })}>{t('settings.agent.openPage')}</a>
  </Line>
);

export function AddAgent() {
  const { value } = useAgents();
  const [isOpen, setOpen] = useKept('settings untried', false);
  // Those one can get: an agent nobody can say how to get is of no use here.
  const absent = value?.agents.filter(({ installed, own, state, toDo }) => !installed && !own && (state === 'looking' || toDo)) ?? [];
  const missing = absent.filter(({ untried }) => !untried);
  const untried = absent.filter((agent) => agent.untried);
  return (
    <Leaf name={t('settings.agent.add')}>
      {missing.length > 0 && (
        <Part name={t('settings.agent.found')}>
          {missing.map((agent) => <Known key={agent.id} agent={agent} />)}
        </Part>
      )}
      {untried.length > 0 && (
        <Fold name={t('settings.agent.untried')} sum={untried.length} open={isOpen} onOpen={setOpen}>
          {untried.map((agent) => <Known key={agent.id} agent={agent} />)}
        </Fold>
      )}
      <OwnAgent />
    </Leaf>
  );
}
