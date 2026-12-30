import { Ellipsis, RefreshCw, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { z } from 'zod';
import { PluginsSchema, type PluginLine, type SideName } from '../../../protocol/agent-files.ts';
import { answersChanged } from '../../live/answers.ts';
import { Button } from '../../parts/button.tsx';
import { Choice } from '../../parts/choice.tsx';
import { Field } from '../../parts/field.tsx';
import { Logo } from '../../parts/logo.tsx';
import { Menu } from '../../parts/menu.tsx';
import { Notice } from '../../parts/notice.tsx';
import { Switch } from '../../parts/switch.tsx';
import { useTerminalHere } from '../../start/agent-sign-in.tsx';
import { facts, said, t } from '../../words/words.ts';
import { Form, Line, Part, useScope } from '../pieces.tsx';
import { useDesk, useOneAgents, type OneAgent } from './ask.ts';
import { FindField, Loaded, Outer, plain, useDeskAct } from './shared.tsx';

/** The plugins of the agents. Each is brought in, up to date and away by its agent's own command, in a terminal on this page. */
export function Plugins() {
  const plugins = useDesk('plugins', PluginsSchema);
  const agents = useOneAgents();
  return (
    <Outer name={t('desk.plugins.name')} note={t('desk.plugins.note')}>
      <Loaded answer={plugins}>
        {({ plugins: all, troubles }) => (agents ? <AllPlugins plugins={all} troubles={troubles} agents={agents} again={plugins.again} /> : <p className="desk-empty" role="status">{t('desk.looking')}</p>)}
      </Loaded>
    </Outer>
  );
}

/** The agent's command says the same plugin on both sides; it is one. */
const once = (plugins: PluginLine[]) => plugins.filter((one, index) => plugins.findIndex(({ id, scope }) => id === one.id && scope === one.scope) === index);

function AllPlugins({ plugins, troubles, agents, again }: { plugins: PluginLine[]; troubles: { agent: string; text: string }[]; agents: OneAgent[]; again: () => void }) {
  const [typed, setTyped] = useState('');
  const [project] = useScope();
  const [does, setDoes] = useState('');
  const [isMaking, setMaking] = useState(false);
  const { act, trouble } = useDeskAct();
  const here = useTerminalHere({ says: t('desk.plugins.runs', { agent: does }), onLeft: () => answersChanged(['agent-files']) });
  const run = ({ agent, ...wish }: { agent: OneAgent; side: SideName; act: 'add' | 'source' | 'update' | 'remove'; name: string; scope?: string | null }) => {
    setDoes(agent.label);
    return here.open('/api/agent-files/plugins/run', { project, agent: agent.id, ...wish });
  };
  const mine = agents.filter(({ person, project }) => person.plugins || project?.plugins);
  const hasNone = mine.filter(({ id }) => !plugins.some(({ agent }) => agent === id) && !troubles.some(({ agent }) => agent === id));
  const able = mine.filter(({ person }) => person.pluginActs);
  // Those of one agent stand together, in the order of the agents.
  const all = mine.flatMap((agent) => once(plugins.filter((plugin) => plugin.agent === agent.id)).map((plugin) => ({ agent, plugin })));
  const shown = all.filter(({ agent, plugin: { name, skills } }) => plain(`${name} ${skills.join(' ')} ${agent.label}`).includes(plain(typed.trim())));
  const none = t('desk.plugins.none', { agents: hasNone.map(({ label }) => label).join(', ') });
  if (mine.length === 0) return <p className="desk-empty">{t('desk.plugins.noAgent')}</p>;
  return (
    <Part
      name={t('desk.plugins.name')} onAdd={able.length > 0 && (() => { here.hush(); setMaking(true); })} none={hasNone.length === mine.length && none}
      form={here.isOpen ? (
        <>
          {here.terminal}
          <div className="leaf-acts"><Button label={t('keys.close')} onPress={here.leave} /></div>
        </>
      ) : isMaking && <NewPlugin agents={able} trouble={here.trouble} onRun={run} onLeave={() => { here.hush(); setMaking(false); }} />}
    >
      {all.length > 10 && <FindField label={t('desk.plugins.find')} value={typed} onChange={setTyped} />}
      {mine.flatMap(({ id, label }) => troubles.filter(({ agent }) => agent === id).map(({ text }) => (
        <Notice key={id} level="trouble" answers={<Button kind="bare" label={t('state.tryAgain')} onPress={again} />}>{t('desk.plugins.failed', { agent: label, why: said(text) })}</Notice>
      )))}
      {shown.map(({ agent, plugin }) => (
        <div key={`${agent.id} ${plugin.id} ${plugin.scope}`} className="desk-switch">
          <Logo of={agent.id} />
          <Switch
            label={plugin.name} hint={factsOf(agent.label, plugin)} on={plugin.on ?? true} off={plugin.canSwitch ? undefined : `${t('desk.plugins.noSwitch', { agent: agent.label })} ${factsOf(agent.label, plugin)}`}
            onChange={(on) => void act(z.unknown(), 'turn', { kind: 'plugin', agent: agent.id, side: plugin.side, id: plugin.id, scope: plugin.scope, on })}
          />
          {agent[plugin.side]?.pluginActs && plugin.scope !== 'managed' && (
            <Menu
              button={<Button icon={Ellipsis} hint={t('desk.plugins.acts', { name: plugin.name })} off={here.isOpen} />}
              items={(['update', 'remove'] as const).map((what) => ({ label: t(what === 'update' ? 'settings.versions.update' : 'settings.env.removeIt'), icon: what === 'update' ? RefreshCw : Trash2, danger: what === 'remove', onPress: () => run({ agent, side: plugin.side, act: what, name: plugin.id, scope: plugin.scope }) }))}
            />
          )}
        </div>
      ))}
      {all.length > 0 && shown.length === 0 && <p className="desk-empty">{t('desk.nothingFound', { words: typed.trim() })}</p>}
      {hasNone.length > 0 && hasNone.length < mine.length && <p className="leaf-sum">{none}</p>}
      {trouble}
      {!isMaking && here.trouble}
    </Part>
  );
}

function NewPlugin({ agents, trouble, onRun, onLeave }: { agents: OneAgent[]; trouble: ReactNode; onRun: (wish: { agent: OneAgent; side: SideName; act: 'add' | 'source'; name: string }) => Promise<boolean>; onLeave: () => void }) {
  const [id, setId] = useState('');
  const [what, setWhat] = useState<'add' | 'source'>('add');
  const [name, setName] = useState('');
  const agent = agents.find((one) => one.id === id) ?? agents[0]!;
  const acts = agent.person.pluginActs!;
  const its = acts.source === null ? 'add' : what;
  const start = async () => { if (await onRun({ agent, side: 'person', act: its, name: name.trim() })) onLeave(); };
  return (
    <Form act={t('desk.add')} off={!name.trim()} trouble={trouble} onDo={start} onLeave={onLeave}>
      <Line name={t('desk.plugins.ofAgent')}>
        <Menu button={<Button opens icon={<Logo of={agent.id} />} label={agent.label} />} items={agents.map((one) => ({ label: one.label, on: one === agent, onPress: () => setId(one.id) }))} />
      </Line>
      {acts.source !== null && (
        <Line name={t('desk.plugins.what')}>
          <Choice name={t('desk.plugins.what')} value={what} onChange={setWhat} options={[{ value: 'add', label: t('desk.plugins.plugin') }, { value: 'source', label: t('desk.plugins.marketplace') }]} />
        </Line>
      )}
      <Field look="row" label={t('desk.plugins.called')} note={t('desk.plugins.likeThis', { example: its === 'source' ? acts.source! : acts.example })} value={name} onChange={setName} />
    </Form>
  );
}

/** As Claude calls them; another agent may have words of its own. */
const isKnown = (scope: string) => scope === 'user' || scope === 'project' || scope === 'local' || scope === 'managed';

const factsOf = (agent: string, { version, scope, skills }: PluginLine): string => facts(
  agent, version && version !== 'unknown' && t('desk.plugins.version', { version }), scope && (isKnown(scope) ? t(`desk.plugins.scopes.${scope}`) : t('desk.plugins.scope', { scope })),
  skills.length > 0 && t('desk.plugins.skills', { skills: skills.slice(0, 6).join(', ') + (skills.length > 6 ? '…' : '') }),
);
