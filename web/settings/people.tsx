import { Ellipsis } from 'lucide-react';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { machineOf } from '../../protocol/machines.ts';
import { InviteSchema, PeopleSchema, PersonSpaceSchema, type Invite, type Person, type PersonWish } from '../../protocol/people.ts';
import { useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { useAsked } from '../live/use-asked.ts';
import { useLists } from '../live/use-store.ts';
import { Avatar } from '../parts/avatar.tsx';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Field } from '../parts/field.tsx';
import { Menu } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { ProjectMark } from '../parts/project-mark.tsx';
import { ProjectPicker } from '../list/project-picker.tsx';
import { Switch } from '../parts/switch.tsx';
import { moment, t } from '../words/words.ts';
import { CodeShown, opensOnlyHere } from './devices.tsx';
import { Form, Leaf, Line, Part, useAttempt } from './pieces.tsx';
import { sizeOf } from './size.ts';

const nothing = z.unknown();
const where = '/api/people';
const wayOf = (id: string) => `${where}/${encodeURIComponent(id)}`;

/** What of somebody the owner sees: numbers, and never what they work on. */
function factsOf({ devices, working, since, terminal, asks }: Person): string {
  return [
    t('settings.people.devices', { count: devices }), working > 0 ? t('settings.people.working', { count: working }) : t('settings.people.idle'),
    !terminal && t('settings.people.noTerminal'), asks && t('settings.people.asks'), t('settings.people.since', { time: moment(since) }),
  ].filter(Boolean).join(', ');
}

function useSpace(id: string): string | null {
  const { value } = useAsked(PersonSpaceSchema, `${wayOf(id)}/space`);
  return value && (value.isAll ? sizeOf(value.bytes) : t('settings.people.over', { size: sizeOf(value.bytes) }));
}

/** The code somebody is invited by. It goes away when it was used or is over. */
function InviteShown({ invite, onOver }: { invite: Invite; onOver: () => void }) {
  useEffect(() => {
    const ends = setTimeout(onOver, Math.max(0, invite.until - Date.now()));
    return () => clearTimeout(ends);
  }, [invite, onOver]);
  return <CodeShown code={invite}><p>{t(opensOnlyHere(invite.link) ? 'settings.people.onlyHere' : 'settings.people.reach')}</p></CodeShown>;
}

function PersonLine({ person, onLeave }: { person: Person; onLeave: () => void }) {
  const { id, name, shared, devices } = person;
  const { projects } = useLists();
  const { trouble, attempt } = useAttempt();
  const space = useSpace(id);
  const [draft, setDraft] = useState<string | null>(null);
  const [code, setCode] = useState<{ invite: Invite; before: number } | null>(null);
  const send = (body: PersonWish) => ask(nothing, wayOf(id), { method: 'POST', body });
  const wish = (body: PersonWish) => attempt(() => send(body));
  const save = async () => {
    await send({ do: 'name', name: draft!.trim() });
    setDraft(null);
  };
  const more = projects.filter((project) => !project.missing && machineOf(project.id) === null && !shared.some(({ path }) => path === project.path));
  return (
    <div role="group" aria-label={name}>
      <Line lead={<Avatar name={name} />} name={<bdi>{name}</bdi>} note={[factsOf(person), space].filter(Boolean).join(', ')}>
        {more.length > 0 && <ProjectPicker button={<Button kind="bare" opens label={t('settings.people.share')} />} only={(one) => more.includes(one)} onPick={(project) => void wish({ do: 'share', project })} />}
        <Menu button={<Button icon={Ellipsis} hint={name} />} items={[
          { label: t('settings.people.moreWays'), onPress: () => void attempt(async () => setCode({ invite: await ask(InviteSchema, wayOf(id), { method: 'POST', body: { do: 'code' } }), before: devices })) },
          { label: t('settings.people.rename'), onPress: () => setDraft(name) },
          { label: t('settings.people.takeOff'), danger: true, onPress: onLeave },
        ]} />
      </Line>
      {shared.map(({ path, name: project }) => (
        <Line key={path} lead={<ProjectMark of={projects.find((one) => one.path === path) ?? { id: path, name: project }} />} name={<bdi>{project}</bdi>} note={<bdi dir="ltr">{path}</bdi>}>
          <Button kind="bare" label={t('settings.people.unshare')} onPress={async () => void (await wish({ do: 'unshare', path }))} />
        </Line>
      ))}
      {code && devices <= code.before && <InviteShown invite={code.invite} onOver={() => setCode(null)} />}
      {draft !== null && (
        <Form act={t('settings.people.save')} off={!draft.trim()} onDo={save} onLeave={() => setDraft(null)}>
          <Field look="row" label={t('settings.people.newName')} value={draft} onChange={setDraft} />
        </Form>
      )}
      {trouble}
    </div>
  );
}

function GoneLine({ person: { id, name }, onDelete }: { person: Person; onDelete: (size: string | null) => void }) {
  const space = useSpace(id);
  return (
    <Line lead={<Avatar name={name} />} name={<bdi>{name}</bdi>} note={space ? t('settings.people.folderLeft', { size: space }) : t('settings.people.measuring')}>
      <Button kind="bare" label={t('settings.people.deleteFolder')} onPress={() => onDelete(space)} />
    </Line>
  );
}

function InviteSomebody({ people, onLeave }: { people: Person[]; onLeave: () => void }) {
  const [name, setName] = useState('');
  const [terminal, setTerminal] = useState(true);
  const [asks, setAsks] = useState(false);
  const [shown, setShown] = useState<{ invite: Invite; before: string[] } | null>(null);
  const cameIn = shown && people.find(({ id }) => !shown.before.includes(id));
  const make = async () => {
    const invite = await ask(InviteSchema, where, { method: 'POST', body: { name: name.trim(), terminal, asks } });
    setShown({ invite, before: people.map(({ id }) => id) });
    setName('');
  };
  if (cameIn) return <Notice level="info" onClose={onLeave}>{t('settings.people.cameIn', { name: cameIn.name })}</Notice>;
  if (shown) {
    return (
      <>
        <InviteShown invite={shown.invite} onOver={() => setShown(null)} />
        <div className="leaf-acts"><Button kind="bare" label={t('settings.people.another')} onPress={() => setShown(null)} /><Button kind="bare" label={t('keys.close')} onPress={onLeave} /></div>
      </>
    );
  }
  return (
    <Form act={t('settings.people.makeCode')} off={!name.trim()} onDo={make} onLeave={onLeave}>
      <Notice level="info" name={t('settings.people.trust')}>{t('settings.people.trustWhy')}</Notice>
      <Field look="row" label={t('settings.people.name')} value={name} onChange={setName} />
      <div className="leaf-switch"><Switch label={t('settings.people.withTerminal')} on={terminal} onChange={setTerminal} /></div>
      <div className="leaf-switch"><Switch label={t('settings.people.askFirst')} hint={t('settings.people.noWall')} on={asks} onChange={setAsks} /></div>
    </Form>
  );
}

/** Who else may use this computer, each with a CinderTrack of their own. Only the owner has this page. */
export function PeoplePage() {
  const { value, error, again } = useAnswer(PeopleSchema, where);
  const [leaving, setLeaving] = useState<{ person: Person; size?: string | null } | null>(null);
  const [isInviting, setInviting] = useState(false);
  const { trouble, attempt } = useAttempt();
  const deleting = useAttempt();
  const people = value?.people ?? [];
  const [here, gone] = [people.filter(({ state }) => state === 'here'), people.filter(({ state }) => state === 'off')];
  const isFolder = leaving?.size !== undefined;
  const go = async () => {
    // Each says why in the card it was pressed in.
    await (isFolder ? deleting.attempt : attempt)(() => ask(nothing, `${wayOf(leaving!.person.id)}${isFolder ? '/folder' : ''}`, { method: 'DELETE' }));
    setLeaving(null);
  };
  const name = leaving?.person.name ?? '';
  return (
    <Leaf name={t('settings.people.title')} note={t('settings.people.about')}>
      {error && !value && <Notice level="trouble">{t('settings.people.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>}
      {value && (
        <Part
          name={t('settings.people.list')} onAdd={value.can && (() => setInviting(true))} none={here.length === 0 && t(value.can ? 'settings.people.none' : 'settings.people.cannot')}
          form={isInviting && <InviteSomebody people={here} onLeave={() => setInviting(false)} />}
        >
          {here.map((person) => <PersonLine key={person.id} person={person} onLeave={() => setLeaving({ person })} />)}
          {here.length > 0 && <p className="leaf-sum">{t('settings.people.sharedNote')}</p>}
          {here.length > 0 && !value.can && <p className="leaf-sum">{t('settings.people.cannot')}</p>}
          {trouble}
        </Part>
      )}
      {gone.length > 0 && (
        <Part name={t('settings.people.gone')}>
          {gone.map((person) => <GoneLine key={person.id} person={person} onDelete={(size) => setLeaving({ person, size })} />)}
          {deleting.trouble}
        </Part>
      )}
      <Dialog
        name={t(isFolder ? 'settings.people.deleteAsk' : 'settings.people.offAsk', { name })} open={leaving !== null} onClose={() => setLeaving(null)}
        answers={<><Button label={t('settings.people.keep')} onPress={() => setLeaving(null)} /><Button label={t(isFolder ? 'settings.people.deleteYes' : 'settings.people.offYes')} onPress={go} /></>}
      >
        <p>{isFolder ? t('settings.people.deleteWhat', { size: leaving?.size ?? '?' }) : t('settings.people.offWhat', { name })}</p>
      </Dialog>
    </Leaf>
  );
}
