import type { ReactNode } from 'react';
import { installsHere, signInCommand, type Agent } from '../../protocol/services.ts';
import { go } from '../frame/place.ts';
import { useAgentsAt, useMachineOf } from '../live/machines.ts';
import { Button } from '../parts/button.tsx';
import { useInstall, useSignIn } from '../start/agent-sign-in.tsx';
import { t } from '../words/words.ts';
import { lookAgain } from './asked.ts';
import { webAddress } from './form.ts';

const Again = ({ id, beside }: { id?: string; beside: string }) => <Button onPress={() => lookAgain(id, beside).then(() => {}, () => {})} label={t('box.lookAgain')} />;

/** What a message waits for while its agent is not there or signed out, on the computer where the chat works, with the way to mend it in place. Null: no agent is there at all. */
export function AgentLacks({ agent, beside }: { agent: Agent | null; beside: string }): ReactNode {
  const name = useMachineOf(beside)?.name ?? '';
  if (agent) return <Lacks agent={agent} beside={beside} name={name} />;
  return (
    <div className="blocked" role="status">
      <p>{t('settings.machineThere.noAgent', { machine: name })}</p>
      <Button onPress={() => go({ view: 'settings', page: 'machines' })} label={t('settings.machineThere.addAgent')} />
      <Again beside={beside} />
    </div>
  );
}

function Lacks({ agent, beside, name }: { agent: Agent; beside: string; name: string }): ReactNode {
  const machine = useAgentsAt(beside);
  const [signIn, install] = [useSignIn(agent, machine), useInstall(agent, machine)];
  const { id, label, installed, toDo } = agent;
  const here = signInCommand(agent) ? signIn : installsHere(agent) ? install : null;
  const page = toDo?.address ? webAddress(toDo.address) : null;
  const what = installed ? 'signedOutAgent' : 'missingAgent';
  return (
    <>
      <div className="blocked" role="status">
        <p>
          {machine === null ? t(`box.${what}`, { agent: label }) : t(`settings.machineThere.${what}`, { agent: label, machine: name })}
          {toDo?.command && !(here && installed) && <> {!here && `${t('box.runThis')} `}<code dir="ltr">{toDo.command}</code></>}
        </p>
        {here?.button}
        {page && <Button kind="bare" onPress={() => void window.open(page, '_blank', 'noopener,noreferrer')} label={t(installed ? 'box.openPage' : 'settings.agent.openPage')} />}
        <Again id={id} beside={beside} />
      </div>
      {here?.trouble}
      {here?.terminal}
    </>
  );
}
