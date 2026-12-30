import { ChevronRight, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';
import { HelperLineSchema, MadeSchema, type HelperLine, type SideName } from '../../../protocol/agent-files.ts';
import { addressOf, go } from '../../frame/place.ts';
import { Button } from '../../parts/button.tsx';
import { Logo } from '../../parts/logo.tsx';
import { Notice } from '../../parts/notice.tsx';
import { Switch } from '../../parts/switch.tsx';
import { facts, t } from '../../words/words.ts';
import { Part } from '../pieces.tsx';
import { nameOf, sideName, useDesk, useOneAgents, useProjectHere, type OneAgent } from './ask.ts';
import { MakeForm } from './make-form.tsx';
import { FindField, Inner, Loaded, Missing, open, Outer, pageOf, plain, tellGone, ToAgent, useDeskAct } from './shared.tsx';
import { TextEdit } from './text-edit.tsx';

export function Helpers({ at }: { at?: string }) {
  const helpers = useDesk('helpers', z.array(HelperLineSchema));
  const agents = useOneAgents();
  if (at && at !== 'new') return <Loaded answer={helpers}>{(all) => <OneHelper key={at} path={at} helper={all.find(({ path }) => path === at)} agents={agents ?? []} />}</Loaded>;
  const note = <span>{t('desk.helpers.note')} <a className="leaf-link" href={addressOf({ view: 'settings', page: 'work' })}>{t('settings.work.delegation')}</a></span>;
  return (
    <Outer name={t('desk.helpers.name')} note={note}>
      <Loaded answer={helpers}>{(all) => (agents ? <AllHelpers helpers={all} agents={agents} isNew={at === 'new'} /> : <p className="desk-empty" role="status">{t('desk.looking')}</p>)}</Loaded>
    </Outer>
  );
}

function AllHelpers({ helpers, agents, isNew }: { helpers: HelperLine[]; agents: OneAgent[]; isNew: boolean }) {
  const [typed, setTyped] = useState('');
  const [isMaking, setMaking] = useState(isNew);
  const project = useProjectHere();
  const { act, trouble } = useDeskAct();
  // Those of one agent stand together, in the order of the agents.
  const mine = agents.flatMap(({ id, label }) => helpers.filter(({ agent }) => agent === id).map((one) => ({ ...one, label })));
  const shown = mine.filter(({ name, about, label }) => plain(`${name} ${about} ${label}`).includes(plain(typed.trim())));
  const fixed = new Set(shown.filter(({ canSwitch, version }) => !canSwitch && version !== null).map(({ label }) => label));
  return (
    <Part
      name={t('settings.homes.subagents')} onAdd={() => setMaking(true)} none={mine.length === 0 && t('desk.helpers.none')}
      form={isMaking && <MakeForm kind="helper" agents={agents} onLeave={() => setMaking(false)} />}
    >
      {mine.length > 10 && <FindField label={t('desk.helpers.find')} value={typed} onChange={setTyped} />}
      {shown.map(({ path, name, about, agent, label, side, on, canSwitch, version }) => {
        const hint = `${facts(label, project && side === 'project' && sideName(side, project.name))}. ${about}`;
        return (
          <div key={path} className="desk-switch">
            <Logo of={agent} />
            <Switch label={name} hint={hint} on={on} off={canSwitch ? undefined : version === null ? t('desk.helpers.broken') : hint} onChange={(next) => void act(z.unknown(), 'turn', { kind: 'helper', path, on: next })} />
            <Button kind="bare" icon={ChevronRight} hint={t('desk.open', { name })} onPress={() => open('helpers', path)} />
          </div>
        );
      })}
      {mine.length > 0 && shown.length === 0 && <p className="desk-empty">{t('desk.nothingFound', { words: typed.trim() })}</p>}
      {[...fixed].map((agent) => <p key={agent} className="leaf-sum">{t('desk.helpers.noSwitch', { agent })}</p>)}
      {trouble}
    </Part>
  );
}

function OneHelper({ path, helper, agents }: { path: string; helper: HelperLine | undefined; agents: OneAgent[] }) {
  const project = useProjectHere();
  const { project: projectId, act, trouble } = useDeskAct();
  const [left, setLeft] = useState<string[]>([]);
  if (!helper) return <Missing page="helpers" back={t('desk.helpers.name')} name={nameOf(path)} />;
  const { name, about, agent: of, side, on, canSwitch, version, link } = helper;
  const agent = agents.find(({ id }) => id === of);

  async function remove(): Promise<void> {
    const gone = await act(z.object({ copy: z.string() }), 'remove', { path, version });
    if (!gone) return;
    tellGone(z.unknown(), name, `copies/${gone.copy}/back`, { project: projectId });
    go({ view: 'settings', page: 'helpers' }, { replace: true });
  }
  async function copy(to: OneAgent, where: SideName): Promise<void> {
    const made = await act(MadeSchema, 'copy', { kind: 'helper', path, to: { agent: to.id, side: where } });
    if (made && made.left.length === 0) go({ view: 'settings', page: pageOf('helpers', made.path) });
    else if (made) setLeft(made.left);
  }
  return (
    <Inner page="helpers" back={t('desk.helpers.name')} name={name} note={<><span>{agent?.label}</span><span>{sideName(side, project?.name)}</span></>}>
      {about && <p className="wrote about"><bdi>{about}</bdi></p>}
      {left.length > 0 && <Notice level="info" onClose={() => setLeft([])}>{t('desk.helpers.left', { fields: left.join(', ') })}</Notice>}
      <Part>
        <div className="desk-switch">
          <Switch label={t('desk.helpers.on')} hint={t('desk.helpers.onNote')} on={on} off={canSwitch ? undefined : t('desk.helpers.noSwitch', { agent: agent?.label ?? '' })} onChange={(next) => void act(z.unknown(), 'turn', { kind: 'helper', path, on: next })} />
        </div>
      </Part>
      <Part
        name={t('desk.words')}
        aside={
          <>
            <ToAgent label={t('desk.copyTo')} agents={agents} takes={(one, where) => Boolean(one[where]?.helpers) && !(one.id === of && where === side)} onChoose={copy} />
            <Button kind="bare" icon={Trash2} hint={t(link ? 'desk.dropLink' : 'desk.remove')} onPress={remove} />
          </>
        }
      >
        <TextEdit path={path} />
      </Part>
      {trouble}
    </Inner>
  );
}
