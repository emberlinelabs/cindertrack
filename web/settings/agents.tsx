import { useEffect, useState, type ReactNode } from 'react';
import { z } from 'zod';
import { HabitsSchema } from '../../protocol/agent-own.ts';
import { AgentSchema, CardTriedSchema, installsHere, signsInHere, type Agent } from '../../protocol/services.ts';
import { glance } from '../chat/asked.ts';
import { accountsIn, effortWord } from '../chat/models.ts';
import { addressOf, go } from '../frame/place.ts';
import { BeginsAsSchema } from '../../protocol/begins-as.ts';
import { answersChanged, useAnswer } from '../live/answers.ts';
import { useGuest } from '../live/guest.ts';
import { ask } from '../live/ask.ts';
import { useKept } from '../frame/kept.ts';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Code } from '../parts/code.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Field } from '../parts/field.tsx';
import { Fold } from '../parts/fold.tsx';
import { Logo } from '../parts/logo.tsx';
import { Menu } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { Switch } from '../parts/switch.tsx';
import { useInstall, useSignIn } from '../start/agent-sign-in.tsx';
import { said, t, type WordKey } from '../words/words.ts';
import { AccountPart } from './account.tsx';
import { AccountLine } from './accounts.tsx';
import { useAgents } from './ask.ts';
import { CloudPart } from './cloud.tsx';
import { CreditsPart } from './credits.tsx';
import { Lines } from './desk/shared.tsx';
import { EnvironmentPart } from './environment.tsx';
import { habitsOf, HabitsPart } from './habits.tsx';
import { ModelsPart } from './models.tsx';
import { OwnRulesPart } from './own-rules.tsx';
import { Advanced, Form, Leaf, Line, Part, ScopeWords, useAttempt } from './pieces.tsx';
import { LastingRules } from './rules.tsx';
import { VersionPart } from './versions.tsx';

const post = async (where: string, body?: unknown, method: 'POST' | 'DELETE' = 'POST') => {
  await ask(z.unknown(), where, { method, body });
  answersChanged(['agents']);
};

/** In words how it stands with an agent. */
export function stateOf({ state, trouble, installed, signedIn, account, isFree, toDo, isMet }: Agent): string {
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
        {here?.trouble}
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
      <AccountLine agent={agent} />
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
      {trouble}
    </Part>
  );
}

/** The rows that stand folded on the page of every agent, for whoever looks for one of them. */
const rare: WordKey[] = [
  'settings.habits.style', 'settings.habits.reserve', 'settings.habits.foldAt', 'settings.habits.sandbox', 'settings.habits.auto', 'settings.habits.excluded', 'settings.habits.summary', 'settings.habits.checkup',
  'settings.ownRules.name', 'settings.cloud.name', 'settings.env.name', 'settings.env.byKey', 'settings.env.args',
];

export function AgentPage({ id }: { id: string }) {
  const guest = useGuest();
  const habits = useAnswer(HabitsSchema, habitsOf(id)).value?.habits;
  const { value, error, again } = useAgents();
  const { trouble, attempt } = useAttempt();
  /** One of the person's own is to go. That is asked: a card is not known here any more, and a command only comes back if its program answers. */
  const [isGoing, setGoing] = useState(false);
  const agent = value?.agents.find((one) => one.id === id);
  useEffect(() => glance(''), []);
  if (!agent) {
    if (error) return <Leaf name={id}><Notice level="trouble">{t('settings.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice></Leaf>;
    return <Leaf name={id}><p>{t(value ? 'settings.nothingFound' : 'settings.loading')}</p></Leaf>;
  }
  const { label, own, state, installed, signedIn, isMet } = agent;
  const isReady = installed && signedIn !== false && state !== 'broken';
  /** Nothing stands between the person and a chat with it; else the head says what does. */
  const isIn = isReady && isMet !== false && state !== 'looking';
  return (
    <Leaf name={label} lead={<Logo of={id} size={28} />} note={!isIn && stateOf(agent)}>
      {state === 'slow' && <Notice level="info">{t('settings.agent.slow')}</Notice>}
      {state !== 'looking' && !isReady && <ToDo agent={agent} />}
      {isReady && isMet === false && <Meet agent={agent} />}
      {isIn && <Begins agent={agent} />}
      {state !== 'looking' && <Notices agent={agent} />}
      {(isIn || (installed && accountsIn(agent).length > 0)) && <AccountPart key={`account-${id}`} agent={agent} stands={stateOf(agent)} />}
      {isReady && <CreditsPart key={`credits-${id}`} agent={id} />}
      {isReady && agent.models.length > 0 && <ModelsPart key={`models-${id}`} agent={agent} />}
      {installed && !guest && <VersionPart id={id} />}
      <LastingRules agent={id} label={label} />
      {installed && (
        <Advanced about={[habits && t('settings.habits.name', { agent: label }), t('settings.env.name'), t('settings.env.args')]} holds={rare} agent={label}>
          {/* One chosen on another page is in force here too: Checkup runs in its folder, and only its own rules are shown, also where it has none. */}
          <ScopeWords says="settings.partlyHere" />
          <HabitsPart key={`habits-${id}`} agent={agent} />
          <OwnRulesPart key={`rules-${id}`} agent={agent} />
          {isReady && <CloudPart key={`cloud-${id}`} agent={agent} />}
          <EnvironmentPart key={id} of={{ agent: id }} />
        </Advanced>
      )}
      {own && (
        <Part name={t('settings.agent.command')}>
          <Code text={own.command} />
          <div className="leaf-acts"><Button label={t('settings.agent.forget')} onPress={() => setGoing(true)} /></div>
          {trouble}
          <Dialog
            name={t('settings.lose.agent', { agent: label })} open={isGoing} onClose={() => setGoing(false)}
            answers={<><Button label={t('panel.no')} onPress={() => setGoing(false)} /><Button label={t('settings.env.removeIt')} onPress={async () => { setGoing(false); if (await attempt(() => post(`/api/agents/${own.isCard ? 'cards' : 'own'}/${encodeURIComponent(own.name)}`, undefined, 'DELETE'))) go({ view: 'settings', page: 'add-agent' }, { replace: true }); }} /></>}
          >
            <p>{t('settings.lose.agentWhat')}</p>
          </Dialog>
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

function ByCommand({ by, onLeave }: { by: ReactNode; onLeave: () => void }) {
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
    <Form act={t('settings.agent.tryAndKeep')} busy={isTrying && t('settings.agent.trying')} off={!isWhole} onDo={add} onLeave={onLeave} trouble={trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{t('settings.agent.notAdded', { why: trouble })}</Notice>}>
      {by}
      <Field look="row" label={t('settings.agent.label')} value={label} onChange={setLabel} wrong={isWrong ? t('settings.agent.labelWrong') : undefined} />
      <Field look="row" label={t('settings.agent.command')} note={t('settings.agent.commandHint')} value={command} onChange={setCommand} />
    </Form>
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

function ByCard({ by, onLeave }: { by: ReactNode; onLeave: () => void }) {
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
  return (
    <Form
      act={t('settings.agent.tryAndKeep')} busy={isTrying && t('settings.agent.trying')} off={!card} onDo={add} onLeave={onLeave}
      trouble={trouble.length > 0 && <Notice level="trouble" name={t('settings.agent.cardNot')} onClose={() => setTrouble([])}>{trouble.map((line, index) => <span className="leaf-said" key={index}><bdi>{line}</bdi></span>)}</Notice>}
    >
      {by}
      <Lines label={t('settings.agent.card')} hint={t('settings.agent.cardHint')} rows={12} value={text} onChange={setText} wrong={text.trim() !== '' && !card ? t('settings.agent.cardWrong') : undefined} />
      <p className="leaf-sum">{t('settings.agent.cardNote')}</p>
    </Form>
  );
}

function OwnAgent() {
  const [isOpen, setOpen] = useState(false);
  const [way, setWay] = useState<By>('command');
  const by = (
    <Line name={t('settings.agent.by')}>
      <Choice name={t('settings.agent.by')} value={way} onChange={setWay} options={[{ value: 'command', label: t('settings.agent.byCommand') }, { value: 'card', label: t('settings.agent.byCard') }]} />
    </Line>
  );
  const By = way === 'command' ? ByCommand : ByCard;
  return <Part name={t('settings.agent.own')} onAdd={() => setOpen(true)} none={t('settings.agent.ownNote')} form={isOpen && <By by={by} onLeave={() => setOpen(false)} />} />;
}

const Known = ({ agent: { id, label, state } }: { agent: Agent }) => (
  <Line lead={<Logo of={id} />} name={label} note={t(state === 'looking' ? 'settings.agent.looking' : 'settings.agent.notInstalled')}>
    <a className="leaf-link" href={addressOf({ view: 'settings', page: `agent-${id}` })}>{t('settings.agent.toInstall')}</a>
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
          <Part>{untried.map((agent) => <Known key={agent.id} agent={agent} />)}</Part>
        </Fold>
      )}
      <OwnAgent />
    </Leaf>
  );
}
