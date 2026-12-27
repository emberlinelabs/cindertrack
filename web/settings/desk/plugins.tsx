import { Ellipsis, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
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
import { said, t } from '../../words/words.ts';
import { Line, Part, useScope } from '../pieces.tsx';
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
  const { act, trouble } = useDeskAct();
  const here = useTerminalHere({ says: t('desk.plugins.runs', { agent: does }), onLeft: () => answersChanged(['agent-files']) });
  const run = ({ agent, ...wish }: { agent: OneAgent; side: SideName; act: 'add' | 'source' | 'update' | 'remove'; name: string; scope?: string | null }) => {
    setDoes(agent.label);
    return here.open('/api/agent-files/plugins/run', { project, agent: agent.id, ...wish });
  };
  const mine = agents.filter(({ person, project }) => person.plugins || project?.plugins);
  const hasNone = mine.filter(({ id }) => !plugins.some(({ agent }) => agent === id) && !troubles.some(({ agent }) => agent === id));
  const count = mine.reduce((sum, { id }) => sum + once(plugins.filter(({ agent }) => agent === id)).length, 0);
  if (mine.length === 0) return <p className="desk-empty">{t('desk.plugins.noAgent')}</p>;
  return (
    <>
      {trouble}
      {here.terminal}
      {here.isOpen && <div className="leaf-acts"><Button label={t('keys.close')} onPress={here.leave} /></div>}
      {count > 10 && <FindField label={t('desk.plugins.find')} value={typed} onChange={setTyped} />}
      {mine.filter((agent) => !hasNone.includes(agent)).map((agent) => {
        const { id, label } = agent;
        const own = once(plugins.filter(({ agent }) => agent === id)).filter(({ name, skills }) => plain(`${name} ${skills.join(' ')}`).includes(plain(typed.trim())));
        const failed = troubles.find(({ agent }) => agent === id);
        return (
          <Part key={id} name={label} note={own.length > 0 && t('desk.plugins.count', { count: own.length })}>
            {failed && <Notice level="trouble" answers={<Button kind="bare" label={t('state.tryAgain')} onPress={again} />}>{t('desk.plugins.failed', { agent: label, why: said(failed.text) })}</Notice>}
            {own.length === 0 && !failed && <p className="desk-empty">{t('desk.nothingFound', { words: typed.trim() })}</p>}
            {own.map((plugin) => (
              <div key={`${plugin.id} ${plugin.scope}`} className="desk-switch">
                <Logo of={id} />
                <Switch
                  label={plugin.name} hint={factsOf(plugin)} on={plugin.on ?? true} off={plugin.canSwitch ? undefined : `${t('desk.plugins.noSwitch', { agent: label })} ${factsOf(plugin)}`.trim()}
                  onChange={(on) => void act(z.unknown(), 'turn', { kind: 'plugin', agent: id, side: plugin.side, id: plugin.id, scope: plugin.scope, on })}
                />
                {agent[plugin.side]?.pluginActs && plugin.scope !== 'managed' && (
                  <Menu
                    button={<Button icon={Ellipsis} hint={t('desk.plugins.acts', { name: plugin.name })} off={here.isOpen} />}
                    items={(['update', 'remove'] as const).map((what) => ({ label: t(what === 'update' ? 'settings.versions.update' : 'settings.env.removeIt'), icon: what === 'update' ? RefreshCw : Trash2, danger: what === 'remove', onPress: () => run({ agent, side: plugin.side, act: what, name: plugin.id, scope: plugin.scope }) }))}
                  />
                )}
              </div>
            ))}
          </Part>
        );
      })}
      <NewPlugin agents={mine.filter(({ person }) => person.pluginActs)} isOff={here.isOpen} onRun={run} />
      {hasNone.length > 0 && <p className="desk-empty">{t('desk.plugins.none', { agents: hasNone.map(({ label }) => label).join(', ') })}</p>}
    </>
  );
}

function NewPlugin({ agents, isOff, onRun }: { agents: OneAgent[]; isOff: boolean; onRun: (wish: { agent: OneAgent; side: SideName; act: 'add' | 'source'; name: string }) => Promise<boolean> }) {
  const [id, setId] = useState('');
  const [what, setWhat] = useState<'add' | 'source'>('add');
  const [name, setName] = useState('');
  const agent = agents.find((one) => one.id === id) ?? agents[0];
  if (!agent) return null;
  const acts = agent.person.pluginActs!;
  const its = acts.source === null ? 'add' : what;
  const start = async () => {
    if (!name.trim() || isOff) return;
    if (await onRun({ agent, side: 'person', act: its, name: name.trim() })) setName('');
  };
  return (
    <Part name={t('desk.plugins.install')}>
      <Line name={t('desk.plugins.ofAgent')}>
        <Menu button={<Button opens icon={<Logo of={agent.id} />} label={agent.label} />} items={agents.map((one) => ({ label: one.label, on: one === agent, onPress: () => setId(one.id) }))} />
      </Line>
      {acts.source !== null && (
        <Line name={t('desk.plugins.what')}>
          <Choice name={t('desk.plugins.what')} value={what} onChange={setWhat} options={[{ value: 'add', label: t('desk.plugins.plugin') }, { value: 'source', label: t('desk.plugins.marketplace') }]} />
        </Line>
      )}
      <form className="leaf-text" onSubmit={(event) => { event.preventDefault(); void start(); }}>
        <Field label={t('desk.plugins.called')} value={name} onChange={setName} />
        <small>{t('desk.plugins.likeThis', { example: its === 'source' ? acts.source! : acts.example })}</small>
        <Button label={t('desk.add')} off={!name.trim() || isOff} onPress={start} />
        <input type="submit" hidden />
      </form>
    </Part>
  );
}

/** As Claude calls them; another agent may have words of its own. */
const isKnown = (scope: string) => scope === 'user' || scope === 'project' || scope === 'local' || scope === 'managed';

function factsOf({ version, scope, skills }: PluginLine): string {
  const facts = [version && version !== 'unknown' && t('desk.plugins.version', { version }), scope && (isKnown(scope) ? t(`desk.plugins.scopes.${scope}`) : t('desk.plugins.scope', { scope })), skills.length > 0 && t('desk.plugins.skills', { skills: skills.slice(0, 6).join(', ') + (skills.length > 6 ? '…' : '') })];
  return facts.filter(Boolean).join('. ');
}
