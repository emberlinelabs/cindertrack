import { useState } from 'react';
import { z } from 'zod';
import { ProjectServersSchema, type ProjectServers } from '../../protocol/more-settings.ts';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Logo } from '../parts/logo.tsx';
import { Notice } from '../parts/notice.tsx';
import { Switch } from '../parts/switch.tsx';
import { number, said, t } from '../words/words.ts';
import { Part, useAttempt } from './pieces.tsx';

type Agent = ProjectServers['agents'][number];
type Server = Agent['servers'][number];
const HeardSchema = z.object({ ok: z.boolean(), text: z.string().nullable() });

/** One server: whether our chats here have it, and what it costs them. It is asked only on a press, for that starts it. */
function ServerLine({ project, agent, server, onChange }: { project: string; agent: Agent; server: Server; onChange: (on: boolean) => void }) {
  const { name, side, place, version, line, offThere, on, cost } = server;
  const [isAsking, setAsking] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  async function measure(): Promise<void> {
    setAsking(true);
    setWhy(null);
    try {
      const { ok, text } = await ask(HeardSchema, '/api/agent-files/servers/ask', { method: 'POST', body: { project, spot: { agent: agent.id, side, place, name }, version } });
      if (!ok) setWhy(said(text ?? ''));
    } catch (error) {
      setWhy((error as Error).message);
    }
    setAsking(false);
  }
  const off = offThere ? t('settings.servers.offThere') : agent.can ? undefined : t('settings.servers.cannot', { agent: agent.label });
  return (
    <>
      <div className="skill server">
        <Switch label={name} hint={line} on={on} off={off} onChange={onChange} />
        {cost ? <output>{number(cost.tokens)}</output> : <Button kind="bare" label={t('settings.servers.measure')} busy={isAsking && t('settings.servers.measuring')} onPress={measure} />}
      </div>
      {why !== null && <Notice level="trouble" onClose={() => setWhy(null)}>{t('settings.servers.notHeard', { name, why })}</Notice>}
    </>
  );
}

export function ServersPart({ project }: { project: string }) {
  const address = `/api/settings/servers?${new URLSearchParams({ project })}`;
  const { value, error, again } = useAnswer(ProjectServersSchema, address);
  const { trouble, attempt } = useAttempt();
  const turn = (agent: string, name: string, on: boolean) => attempt(async () => putAnswer(address, await ask(ProjectServersSchema, '/api/settings/servers', { method: 'POST', body: { project, agent, name, on } })));
  return (
    <Part name={t('settings.servers.name')} note={t('settings.servers.note')}>
      {error && !value && <Notice level="trouble">{t('settings.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>}
      {trouble}
      {value?.agents.map((agent) => (
        <div key={agent.id} className="servers-of">
          <h3><Logo of={agent.id} />{agent.label}</h3>
          {agent.servers.map((server) => <ServerLine key={`${server.side} ${server.place} ${server.name}`} project={project} agent={agent} server={server} onChange={(on) => void turn(agent.id, server.name, on)} />)}
        </div>
      ))}
      {value && <p className="leaf-sum">{t(value.agents.length > 0 ? 'settings.servers.holds' : 'settings.servers.none')}</p>}
    </Part>
  );
}
