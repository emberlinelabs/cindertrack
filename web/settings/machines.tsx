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
import { Leaf, Line, Part, useAttempt } from './pieces.tsx';

const nothing = z.unknown();
const wayOf = (id: string) => `/api/machines/${encodeURIComponent(id)}`;

function standing({ state, seenAt, there, words }: Machine): string {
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
      return <><p>{there?.node ? t('settings.machines.nodeOld', { version: there.node }) : t('settings.machines.nodeWhy')}</p><Code text={'nvm install 24\nbrew install node@24'} /></>;
    case 'no-app':
      return offers === null ? <p>{t('settings.machines.noPack')}</p> : (
        <>
          <p>{t('settings.machines.putWhat', { folder: `~/.cindertrack/app/${offers}`, node: there?.node ?? '' })}</p>
          <div className="leaf-acts"><Button label={t('settings.machines.putYes')} onPress={async () => void (await wish({ do: 'put' }))} /></div>
        </>
      );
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

const again: Partial<Record<Machine['state'], 'again' | 'startThere' | 'pairAgain'>> = { away: 'again', failed: 'again', 'not-let-in': 'again', 'no-node': 'again', 'no-app': 'again', 'other-protocol': 'again', stopped: 'startThere', 'signed-out': 'pairAgain' };

function MachineLine({ machine, ours, onRemove }: { machine: Machine; ours: string; onRemove: () => void }) {
  const { id, name, host, state, offers } = machine;
  const { trouble, attempt } = useAttempt();
  const [draft, setDraft] = useState<string | null>(null);
  const wish = (what: MachineWish) => attempt(() => ask(nothing, wayOf(id), { method: 'POST', body: what }));
  const save = async () => {
    if (draft?.trim() && (await wish({ do: 'name', name: draft.trim() }))) setDraft(null);
  };
  const way = again[state];
  const canUpdate = offers !== null && state !== 'no-app';
  const waits = <Waits machine={machine} ours={ours} wish={wish} />;
  return (
    <div className="machine" role="group" aria-label={name}>
      <Line lead={<Monitor />} name={<bdi>{name}</bdi>} note={<>{name !== host && <><bdi>{host}</bdi>, </>}<span role="status">{standing(machine)}</span></>}>
        {canUpdate ? <Button label={t('settings.machines.updateTo', { version: offers })} onPress={async () => void (await wish({ do: 'put' }))} />
          : way && !(state === 'no-app' && offers !== null) && <Button label={t(`settings.machines.${way}`)} onPress={async () => void (await wish({ do: 'again' }))} />}
        <Menu button={<Button icon={Ellipsis} hint={name} />} items={[
          { label: t('settings.machines.rename'), onPress: () => setDraft(name) },
          ...(canUpdate && way ? [{ label: t(`settings.machines.${way}`), onPress: () => void wish({ do: 'again' }) }] : []),
          { label: t('settings.machines.remove'), danger: true, onPress: onRemove },
        ]} />
      </Line>
      <div className="machine-waits">{waits}</div>
      {draft !== null && (
        <form className="leaf-text" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <Field label={t('settings.machines.newName')} value={draft} onChange={setDraft} />
          <Button label={t('settings.machines.save')} off={!draft.trim()} onPress={save} />
        </form>
      )}
      {trouble}
    </div>
  );
}

function AddMachine({ hosts }: { hosts: string[] }) {
  const [host, setHost] = useState('');
  const [wrong, setWrong] = useState<string | undefined>(undefined);
  const add = async (its: string) => {
    if (!its.trim()) return;
    setWrong(undefined);
    await ask(MachineAddedSchema, '/api/machines', { method: 'POST', body: { host: its.trim() } }).then(() => setHost(''), (error: Error) => {
      setHost(its);
      setWrong(error.message);
    });
  };
  return (
    <form className="leaf-text" onSubmit={(event) => { event.preventDefault(); void add(host); }}>
      <Field label={t('settings.machines.host')} value={host} onChange={(next) => { setHost(next); setWrong(undefined); }} wrong={wrong} />
      {wrong === undefined && <small>{t('settings.machines.hostHint')}</small>}
      <div className="leaf-acts">
        <Button label={t('settings.machines.addIt')} off={!host.trim()} onPress={() => add(host)} />
        {hosts.length > 0 && <Menu find={hosts.length > 10} button={<Button kind="bare" opens label={t('settings.machines.fromConfig')} />} items={hosts.map((one) => ({ label: one, onPress: () => void add(one) }))} />}
      </div>
    </form>
  );
}

/** The other computers of the person, each with a CinderTrack of its own. */
export function Machines() {
  const { value, error, again: load } = useAnswer(MachinesSchema, '/api/machines');
  const [leaving, setLeaving] = useState<Machine | null>(null);
  const { trouble, attempt } = useAttempt();
  const remove = async () => {
    await attempt(() => ask(nothing, wayOf(leaving!.id), { method: 'DELETE' }));
    setLeaving(null);
  };
  return (
    <Leaf name={t('settings.machines.name')} note={t('settings.machines.about')}>
      {error && !value && <Notice level="trouble">{t('settings.machines.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={load} /></Notice>}
      {value && (
        <>
          <Part name={t('settings.machines.list')}>
            {value.machines.length === 0 && <p className="leaf-words">{t('settings.machines.none')}</p>}
            {value.machines.map((machine) => <MachineLine key={machine.id} machine={machine} ours={value.version} onRemove={() => setLeaving(machine)} />)}
            {trouble}
          </Part>
          <Part name={t('settings.machines.add')} note={t('settings.machines.addNote')}><AddMachine hosts={value.hosts} /></Part>
        </>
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
