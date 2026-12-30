import { useState } from 'react';
import { z } from 'zod';
import { PastedSchema, type Pasted, type SideName } from '../../../protocol/agent-files.ts';
import { go } from '../../frame/place.ts';
import { Button } from '../../parts/button.tsx';
import { Choice } from '../../parts/choice.tsx';
import { Field } from '../../parts/field.tsx';
import { Logo } from '../../parts/logo.tsx';
import { Menu } from '../../parts/menu.tsx';
import { Notice } from '../../parts/notice.tsx';
import { Switch } from '../../parts/switch.tsx';
import { t } from '../../words/words.ts';
import { Form, Line, useScope } from '../pieces.tsx';
import { tellDesk, useProjectHere, whyOf, type OneAgent } from './ask.ts';
import { SideChoice } from './make-form.tsx';
import { catalogue, type KnownServer } from './server-catalogue.ts';
import { draftOf, emptyDraft, serverOf, type Draft } from './server-draft.ts';
import { EachAgent, Lines, pageOf, useDeskAct } from './shared.tsx';

/** The fields of a server. What is wrong is only said once the person wanted to go on with it. */
export function ServerFields({ draft, onChange, isChecked, streams, folder }: { draft: Draft; onChange: (draft: Draft) => void; isChecked: boolean; streams: readonly ('sse' | 'ws')[]; folder: boolean }) {
  const read = serverOf(draft);
  const wrong = isChecked && 'wrong' in read ? read.wrong : null;
  const set = (part: Partial<Draft>) => onChange({ ...draft, ...part });
  const kinds = ['http', ...streams] as const;
  return (
    <>
      <Line name={t('desk.servers.kind')}><Choice name={t('desk.servers.kind')} value={draft.kind} options={[{ value: 'command', label: t('desk.servers.byCommand') }, { value: 'address', label: t('desk.servers.byAddress') }]} onChange={(kind) => set({ kind })} /></Line>
      {draft.kind === 'command' ? (
        <>
          <Lines label={t('desk.servers.command')} hint={t('desk.servers.commandHint')} rows={2} value={draft.line} onChange={(line) => set({ line })} wrong={wrong === 'line' ? t('desk.servers.wrong.line') : undefined} />
          <Lines label={t('desk.servers.env')} hint={t('desk.servers.envHint')} value={draft.env} onChange={(env) => set({ env })} wrong={wrong === 'env' ? t('desk.servers.wrong.env') : undefined} />
          {(folder || draft.folder) && <Field look="row" label={t('desk.servers.folder')} value={draft.folder} onChange={(at) => set({ folder: at })} />}
        </>
      ) : (
        <>
          <Field look="row" label={t('desk.servers.address')} value={draft.address} onChange={(address) => set({ address })} wrong={wrong === 'address' ? t('desk.servers.wrong.address') : undefined} />
          <Lines label={t('desk.servers.headers')} hint={t('desk.servers.headersHint')} value={draft.headers} onChange={(headers) => set({ headers })} wrong={wrong === 'headers' ? t('desk.servers.wrong.headers') : undefined} />
          {kinds.length > 1 && <Line name={t('desk.servers.stream')}><Choice name={t('desk.servers.stream')} value={draft.stream} options={kinds.map((value) => ({ value, label: value === 'http' ? 'HTTP' : value.toUpperCase() }))} onChange={(stream) => set({ stream })} /></Line>}
        </>
      )}
    </>
  );
}

const needs = { nothing: 'desk.servers.bySelf', 'sign-in': 'desk.servers.bySignIn', key: 'desk.servers.byKey' } as const;
const nameForm = /^[\w-]{1,64}$/;

/** A new server, for one agent or for several at once. */
export function NewServer({ agents, taken, onLeave }: { agents: OneAgent[]; taken: string[]; onLeave: () => void }) {
  const project = useProjectHere();
  const [scope] = useScope();
  const [pasted, setPasted] = useState('');
  const [others, setOthers] = useState<Pasted[]>([]);
  const [isNothing, setNothing] = useState(false);
  const [draft, setDraft] = useState(emptyDraft);
  const [known, setKnown] = useState<KnownServer | null>(null);
  const [side, setSide] = useState<SideName>(project ? 'project' : 'person');
  const [forWhom, setForWhom] = useState<string[] | null>(null);
  const [isChecked, setChecked] = useState(false);
  const [added, setAdded] = useState<string[]>([]);
  const [failed, setFailed] = useState<{ id: string; why: string }[]>([]);
  const { act, trouble } = useDeskAct();

  const able = agents.filter((agent) => (agent[side]?.servers.length ?? 0) > 0);
  const chosen = able.filter(({ id }) => (forWhom ?? [able[0]?.id]).includes(id));
  const places = chosen.map((agent) => agent[side]!.servers[0]!);
  const isNamed = nameForm.test(draft.name);
  /** Nothing is there yet to be added. */
  const isBare = draft.name === '' || (draft.kind === 'command' ? draft.line : draft.address).trim() === '';

  async function read(): Promise<void> {
    const found = await act(PastedSchema, 'servers/read', { text: pasted });
    if (!found) return;
    const [first, ...more] = found.servers;
    setNothing(!first);
    setOthers(found.servers.length > 1 ? found.servers : more);
    if (first) setDraft(draftOf(first.name, first.server));
  }
  async function add(): Promise<void> {
    setChecked(true);
    const wish = serverOf(draft);
    if (!isNamed || 'wrong' in wish || chosen.length === 0) return;
    const [done, not]: [string[], typeof failed] = [[...added], []];
    // One after the other: two agents may keep their servers in one file.
    for (const { id } of chosen.filter((agent) => !added.includes(agent.id))) {
      try {
        await tellDesk(z.unknown(), 'servers', { project: scope, spot: { agent: id, side, place: 0, name: draft.name }, version: null, server: wish.server });
        done.push(id);
      } catch (error) {
        not.push({ id, why: whyOf(error) });
      }
    }
    setAdded(done);
    setFailed(not);
    if (not.length === 0) go({ view: 'settings', page: pageOf('servers', draft.name) }, { replace: true });
  }
  return (
    <Form trouble={trouble} act={t('desk.servers.add', { count: chosen.length })} off={isBare || chosen.length === 0} onDo={add} onLeave={onLeave}>
      <Line name={t('desk.servers.known')} note={known && <a className="leaf-link" href={known.source} target="_blank" rel="noreferrer">{t('desk.servers.source', { name: known.label })}</a>}>
        <Menu
          find button={<Button opens label={known?.label ?? t('desk.servers.pick')} />}
          items={catalogue.map((one) => ({ label: one.label, fact: t(needs[one.needs]), on: one === known, onPress: () => { setKnown(one); setOthers([]); setDraft(draftOf(one.name, one.server)); } }))}
        />
      </Line>
      <Lines label={t('desk.servers.paste')} hint={t('desk.servers.pasteField')} rows={2} value={pasted} onChange={(text) => { setPasted(text); setNothing(false); }} wrong={isNothing ? t('desk.servers.pasteNothing') : undefined} />
      {pasted.trim() && (
        <div className="leaf-acts">
          {others.length > 1 && others.map((one) => <Button key={one.name} kind="bare" label={one.name} on={one.name === draft.name} onPress={() => setDraft(draftOf(one.name, one.server))} />)}
          <Button label={t('desk.servers.fill')} onPress={read} />
        </div>
      )}
      <Field
        look="row" label={t('desk.field.name')} note={taken.includes(draft.name) && t('desk.servers.taken', { name: draft.name })} value={draft.name} onChange={(name) => setDraft({ ...draft, name })}
        wrong={(isChecked || draft.name) && !isNamed ? t('desk.servers.wrong.name') : undefined}
      />
      <ServerFields draft={draft} onChange={setDraft} isChecked={isChecked} streams={(['sse', 'ws'] as const).filter((one) => places.length > 0 && places.every(({ streams }) => streams.includes(one)))} folder={places.every((place) => place.folder)} />
      <SideChoice side={side} onChange={(next) => { setSide(next); setAdded([]); }} />
      <Line name={t('desk.field.for')} note={side === 'project' && t('desk.servers.inGit')} />
      <EachAgent agents={agents} of={null}>{({ id, label, ...of }) => (
        <div key={id} className="desk-switch">
          <Logo of={id} />
          <Switch
            label={label} hint={added.includes(id) ? t('desk.servers.added') : undefined} on={chosen.some((agent) => agent.id === id)} off={(of[side]?.servers.length ?? 0) > 0 ? undefined : t('desk.servers.noPlace', { agent: label })}
            onChange={(on) => setForWhom(on ? [...chosen.map((agent) => agent.id), id] : chosen.map((agent) => agent.id).filter((one) => one !== id))}
          />
        </div>
      )}</EachAgent>
      {failed.map(({ id, why }) => <Notice key={id} level="trouble">{t('desk.servers.notAdded', { agent: agents.find((agent) => agent.id === id)?.label ?? id, why })}</Notice>)}
    </Form>
  );
}
