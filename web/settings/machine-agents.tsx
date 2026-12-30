import { useEffect, useState } from 'react';
import { z } from 'zod';
import type { Machine } from '../../protocol/machines.ts';
import { AgentsSchema, installsHere, signInCommand, type Agent } from '../../protocol/services.ts';
import { go } from '../frame/place.ts';
import { useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { wayOn } from '../live/machines.ts';
import { Button } from '../parts/button.tsx';
import { Code } from '../parts/code.tsx';
import { Logo } from '../parts/logo.tsx';
import { Menu } from '../parts/menu.tsx';
import { CameBack, lookAgain, useInstall, useSignIn, useTerminalHere } from '../start/agent-sign-in.tsx';
import { usePicking } from '../start/begin-in.tsx';
import { t } from '../words/words.ts';
import { stateOf } from './agents.tsx';
import { Line } from './pieces.tsx';
import './machine-agents.css';

/** One agent of that computer: how it stands with it, and what it lacks. */
function AgentThere({ agent, machine }: { agent: Agent; machine: string }) {
  const [signIn, install] = [useSignIn(agent, machine), useInstall(agent, machine)];
  const { id, label, installed, signedIn, toDo } = agent;
  const isNew = installsHere(agent);
  const here = signInCommand(agent) ? signIn : isNew ? install : null;
  const byHand = !here && signedIn !== true && toDo?.command;
  return (
    <div className="machine-agent">
      <Line lead={<Logo of={id} size={16} />} name={<bdi>{label}</bdi>} note={installed ? stateOf(agent) : t('settings.machineThere.notThere')}>{here?.button}</Line>
      {byHand && <p>{t('settings.machineThere.byHand')}</p>}
      {(isNew || byHand) && <Code text={toDo!.command!} />}
      {!installed && toDo?.address && <a className="leaf-link" href={toDo.address} target="_blank" rel="noreferrer">{t('settings.agent.openPage')}</a>}
      {here?.trouble}
      {here?.terminal}
    </div>
  );
}

/** The way on to a chat over there. */
function ChooseFolder({ machine }: { machine: Machine }) {
  const [, setPicking] = usePicking();
  return <Button label={t('frame.otherFolderOn', { machine: machine.name })} onPress={() => { setPicking(machine); go({ view: 'new' }); }} />;
}

/** What stands under a computer from the first time it is reached on: a terminal in which somebody signs in outlives a break of the line. */
export function MachineAgents({ machine }: { machine: Machine }) {
  const isOn = machine.state === 'on';
  const [wasOn, setWasOn] = useState(isOn);
  if (isOn && !wasOn) setWasOn(true);
  // Over ssh alone the agents are those of this computer.
  if (machine.way === 'ssh') return isOn && <div className="machine-agents"><div className="leaf-acts"><ChooseFolder machine={machine} /></div></div>;
  return wasOn && <AgentsThere machine={machine} isOn={isOn} />;
}

/** Its agents and what each of them lacks, a terminal there, and the way on to a chat. */
function AgentsThere({ machine: { id, name }, machine, isOn }: { machine: Machine; isOn: boolean }) {
  const { value } = useAnswer(AgentsSchema, wayOn(id, '/api/agents'));
  const [added, setAdded] = useState<string | null>(null);
  const hand = useTerminalHere({ says: t('settings.machineThere.terminalRuns', { machine: name }), foot: <CameBack machine={id} />, onLeft: () => void lookAgain(undefined, id).catch(() => {}) });
  // One that came or went over there meanwhile is noticed when somebody looks.
  useEffect(() => {
    if (isOn) ask(z.unknown(), wayOn(id, '/api/agents/glance'), { method: 'POST' }).catch(() => {});
  }, [id, isOn]);
  if (!value) return null;
  const missing = value.agents.filter(({ installed }) => !installed);
  const shown = value.agents.filter((agent) => agent.installed || agent.id === added);
  const isLooking = value.agents.some(({ state }) => state === 'looking');
  const isEmpty = shown.length === 0;
  return (
    <div className="machine-agents" data-away={!isOn || undefined}>
      {isEmpty && <p>{t(isLooking ? 'frame.lookingForAgents' : 'settings.machineThere.noAgents')}</p>}
      {shown.map((agent) => <AgentThere key={agent.id} agent={agent} machine={id} />)}
      <div className="leaf-acts">
        {shown.some(({ installed }) => installed) && <ChooseFolder machine={machine} />}
        {missing.length > 0 && <Menu find={missing.length > 10} button={<Button kind={isEmpty ? 'plain' : 'bare'} opens label={t('settings.machineThere.addAgent')} />} items={missing.map((agent) => ({ label: agent.label, onPress: () => setAdded(agent.id) }))} />}
        <Button kind="bare" label={t(hand.isOpen ? 'shell.close' : 'settings.machineThere.terminal')} onPress={hand.isOpen ? hand.leave : async () => void (await hand.open(wayOn(id, '/api/shells'), { projectId: null }))} />
      </div>
      {hand.trouble}
      {hand.terminal}
    </div>
  );
}
