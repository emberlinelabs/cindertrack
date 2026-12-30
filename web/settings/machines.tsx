import { Ellipsis, Monitor } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { z } from 'zod';
import { MachineAddedSchema, MachinesSchema, type Machine, type MachineWish } from '../../protocol/machines.ts';
import { useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Code } from '../parts/code.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Field } from '../parts/field.tsx';
import { Menu } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { moment, said, t } from '../words/words.ts';
import { MachineAgents } from './machine-agents.tsx';
import { PickDistro } from './machine-distro.tsx';
import { NotPut, Through, ToPut } from './machine-put.tsx';
import { isUndecided, MachineWay } from './machine-way.tsx';
import { Form, Leaf, Line, Part, useAttempt } from './pieces.tsx';

const nothing = z.unknown();
const wayOf = (id: string) => `/api/machines/${encodeURIComponent(id)}`;

function standing(machine: Machine): string {
  const { state, seenAt, there, words, way, putting, distro } = machine;
  if (isUndecided(machine)) return t('settings.machineWay.choose');
  if (state === 'pick-distro') return t(distro?.all.length ? 'settings.machineThere.isWindows' : 'settings.machineThere.noLinux');
  if (putting) return t(`settings.machineThere.putting.${putting.step}`);
  if (state === 'on' && way === 'ssh') return t('settings.machineWay.on');
  if (state === 'away') return seenAt === null ? t('settings.machines.state.neverReached') : t('settings.machines.state.away', { time: moment(seenAt) });
  if (state === 'on') return t('settings.machines.state.on', { version: there?.version ?? '' });
  return t(`settings.machines.state.${state}`, { machine: words });
}

/** What stands under a machine that waits for the person: why, and what can be done. */
function Waits({ machine, ours, wish }: { machine: Machine; ours: string; wish: (what: MachineWish) => Promise<unknown> }): ReactNode {
  const { state, words, fingerprint, offers, there, host } = machine;
  switch (state) {
    case 'unknown-key':
      return fingerprint && (
        <>
          <p>{t('settings.machines.keyWhat')}</p>
          <Code text={fingerprint} />
          <p>{t('settings.machines.keyHow')}</p>
          <Code text="ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub" />
          <div className="leaf-acts"><Button label={t('settings.machines.keyYes')} onPress={async () => void (await wish({ do: 'trust', fingerprint }))} /></div>
        </>
      );
    case 'changed-key':
      return <><Notice level="trouble">{t('settings.machines.changedWhy')}</Notice><Code text={words} /></>;
    case 'not-let-in':
      return <><p>{t('settings.machines.letInWhy')}</p><Code text={`ssh ${sshWords(host)}`} /></>;
    case 'no-node':
    case 'no-app':
    case 'putting':
      return <ToPut machine={machine} onYes={() => wish({ do: 'put' })} />;
    case 'pick-distro':
      return <PickDistro machine={machine} onPick={(distro) => wish({ do: 'distro', distro })} />;
    case 'on':
      return <NotPut why={words} />;
    case 'other-protocol':
      return <p>{offers === null ? t('settings.machines.updateHere', { version: there?.version ?? '?', ours }) : t('settings.machines.updateWhat')}</p>;
    case 'failed':
    case 'away':
      return words && <small><bdi>{said(words)}</bdi></small>;
    default:
      return null;
  }
}
/** `sam@studio:22` is not how ssh takes a port. */
function sshWords(host: string): string {
  const [, before = host, port] = /^(.*[^:]):(\d+)$/.exec(host) ?? [];
  return port ? `-p ${port} ${before.replace(/\[(.*)\]/, '$1')}` : host;
}

const again: Partial<Record<Machine['state'], 'again' | 'startThere' | 'pairAgain'>> = { away: 'again', failed: 'again', 'not-let-in': 'again', 'no-node': 'again', 'no-app': 'again', 'other-protocol': 'again', stopped: 'startThere', 'signed-out': 'pairAgain', 'pick-distro': 'again' };

function MachineLine({ machine, ours, onRemove }: { machine: Machine; ours: string; onRemove: () => void }) {
  const { id, name, host, state, offers, distro } = machine;
  const { trouble, attempt } = useAttempt();
  const [draft, setDraft] = useState<string | null>(null);
  const send = (what: MachineWish) => ask(nothing, wayOf(id), { method: 'POST', body: what });
  const wish = (what: MachineWish) => attempt(() => send(what));
  const save = async () => {
    await send({ do: 'name', name: draft!.trim() });
    setDraft(null);
  };
  const [isChanging, setChanging] = useState(false);
  const isOpen = isUndecided(machine);
  const way = isOpen ? undefined : again[state];
  const canUpdate = offers !== null && state !== 'no-app' && !isOpen;
  const waits = isOpen || isChanging ? <MachineWay machine={machine} wish={(what) => wish(what).then(() => setChanging(false))} /> : <Waits machine={machine} ours={ours} wish={wish} />;
  return (
    <div className="machine" role="group" aria-label={name}>
      <Line lead={<Monitor />} name={<bdi>{name}</bdi>} note={<>{name !== host && <><bdi>{host}</bdi>, </>}{distro?.its && <><bdi>{distro.its}</bdi>, </>}<span role="status">{standing(machine)}</span><Through machine={machine} /></>}>
        {canUpdate ? <Button label={t('settings.machines.updateTo', { version: offers })} onPress={async () => void (await wish({ do: 'put' }))} />
          : way && !(state === 'no-app' && offers !== null) && <Button label={t(`settings.machines.${way}`)} onPress={async () => void (await wish({ do: 'again' }))} />}
        <Menu button={<Button icon={Ellipsis} hint={name} />} items={[
          { label: t('settings.machines.rename'), onPress: () => setDraft(name) },
          ...(canUpdate && way ? [{ label: t(`settings.machines.${way}`), onPress: () => void wish({ do: 'again' }) }] : []),
          ...(machine.way ? [{ label: t('settings.machineWay.change'), onPress: () => setChanging(true) }] : []),
          { label: t('settings.machines.remove'), danger: true, onPress: onRemove },
        ]} />
      </Line>
      <div className="machine-waits">{waits}<MachineAgents machine={machine} /></div>
      {draft !== null && (
        <Form act={t('settings.machines.save')} off={!draft.trim()} onDo={save} onLeave={() => setDraft(null)}>
          <Field look="row" label={t('settings.machines.newName')} value={draft} onChange={setDraft} />
        </Form>
      )}
      {trouble}
    </div>
  );
}

function AddMachine({ hosts, onLeave }: { hosts: string[]; onLeave: () => void }) {
  const [host, setHost] = useState('');
  const [wrong, setWrong] = useState<string | undefined>(undefined);
  const put = (its: string) => { setHost(its); setWrong(undefined); };
  const add = () => ask(MachineAddedSchema, '/api/machines', { method: 'POST', body: { host: host.trim() } }).then(onLeave, (error: Error) => setWrong(error.message));
  return (
    <Form act={t('settings.machines.addIt')} off={!host.trim()} onDo={add} onLeave={onLeave}>
      {hosts.length > 0 && (
        <Line name={t('settings.machines.fromConfig')}>
          <Menu find={hosts.length > 10} button={<Button opens label={hosts.includes(host) ? host : t('desk.servers.pick')} />} items={hosts.map((one) => ({ label: one, on: one === host, onPress: () => put(one) }))} />
        </Line>
      )}
      <Field look="row" label={t('settings.machines.host')} note={t('settings.machines.hostHint')} value={host} onChange={put} wrong={wrong} />
      <p className="leaf-sum">{t('settings.machines.addNote')}</p>
    </Form>
  );
}

/** The other computers of the person, each with a CinderTrack of its own. */
export function Machines() {
  const { value, error, again: load } = useAnswer(MachinesSchema, '/api/machines');
  const [leaving, setLeaving] = useState<Machine | null>(null);
  const [isAdding, setAdding] = useState(false);
  const { trouble, attempt } = useAttempt();
  const remove = async () => {
    await attempt(() => ask(nothing, wayOf(leaving!.id), { method: 'DELETE' }));
    setLeaving(null);
  };
  return (
    <Leaf name={t('settings.machines.name')} note={t('settings.machineWay.about')}>
      {error && !value && <Notice level="trouble">{t('settings.machines.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={load} /></Notice>}
      {value && (
        <Part
          name={t('settings.machines.list')} onAdd={() => setAdding(true)} none={value.machines.length === 0 && t('settings.machines.none')}
          form={isAdding && <AddMachine hosts={value.hosts} onLeave={() => setAdding(false)} />}
        >
          {value.machines.map((machine) => <MachineLine key={machine.id} machine={machine} ours={value.version} onRemove={() => setLeaving(machine)} />)}
          {trouble}
        </Part>
      )}
      <Dialog
        name={t('settings.machines.removeAsk', { machine: leaving?.name ?? '' })} open={leaving !== null} onClose={() => setLeaving(null)}
        answers={<><Button label={t('settings.machines.removeNo')} onPress={() => setLeaving(null)} /><Button label={t('settings.machines.removeYes')} onPress={remove} /></>}
      >
        <p>{t('settings.machines.removeWhat')}</p>
      </Dialog>
    </Leaf>
  );
}
