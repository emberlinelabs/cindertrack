import { Ellipsis, KeyRound, Pencil, Undo2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { z } from 'zod';
import type { ProjectLine } from '../../protocol/wire.ts';
import { Prose } from '../chat/markdown.tsx';
import { ask } from '../live/ask.ts';
import { Refused } from '../live/connection.ts';
import { useAsked } from '../live/use-asked.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Code } from '../parts/code.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Field } from '../parts/field.tsx';
import { Fold } from '../parts/fold.tsx';
import { Menu } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { ProjectMark, ProjectName } from '../parts/project-mark.tsx';
import { ProjectPicker } from '../list/project-picker.tsx';
import { Switch } from '../parts/switch.tsx';
import { duration, facts, moment, share, t } from '../words/words.ts';
import { CapMenu } from './caps.tsx';
import { Form, Leaf, Line, Part } from './pieces.tsx';

const KeySchema = z.object({
  id: z.string(), name: z.string(), projects: z.array(z.string()), repositories: z.array(z.string()), budget: z.number().nullable(), waitMinutes: z.number(), free: z.boolean(), push: z.boolean(),
  endsAt: z.number().nullable(), usedAt: z.number().nullable(), over: z.boolean(),
  /** Goes back with a change: one that somebody else has changed since is refused. */
  version: z.string(),
});
const KeysSchema = z.array(KeySchema);
type Key = z.infer<typeof KeySchema>;
const MadeSchema = z.object({ key: KeySchema, secret: z.string() });
type Made = z.infer<typeof MadeSchema>;

const day = 24 * 60 * 60_000;
const waits = [60, 480, 1440];

/** The places a key opens, by name. One that is not on the list any more is not opened either. */
const placesOf = ({ projects, repositories }: Pick<Key, 'projects' | 'repositories'>, known: ProjectLine[]): ReactNode[] =>
  [...known.filter(({ id }) => projects.includes(id)).map((one) => <ProjectName key={one.id} of={one} />), ...repositories.map((id) => `github.com/${id}`)].flatMap((one, n) => (n === 0 ? [one] : [t('state.comma'), one]));

/** For a shell: nothing in a name ends the quotes. */
const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
/** None for a key that opens nothing any more. */
function exampleFor(key: Key, known: ProjectLine[], secret: string): string | null {
  const project = known.find(({ id }) => key.projects.includes(id));
  if (!project && key.repositories.length === 0) return null;
  const place = project ? { project: project.name } : { repository: `https://github.com/${key.repositories[0]}` };
  return [`curl -sS ${location.origin}/api/v1/goals`, `-H "Authorization: Bearer ${secret}"`, `-d ${quoted(JSON.stringify({ ...place, wish: t('settings.api.exampleWish') }))}`].join(' \\\n  ');
}

/**
 * What a key opens and may. `was`: one that is there already; it stays the same key, and nobody sees it again. `isAnew`: somebody else has changed it while one wrote here, and
 * it stands here as they left it; `onChanged`: that has just been heard.
 */
function KeyForm({ was, isAnew = false, onKept, onChanged, onLeave }: { was?: Key; isAnew?: boolean; /** `made`: a new one, with its secret. */ onKept: (made?: Made) => void; onChanged?: () => void; onLeave: () => void }) {
  const { projects } = useLists();
  const [name, setName] = useState(was?.name ?? '');
  // One that is not on the list any more is not opened either, so it does not come along.
  const [chosen, setChosen] = useState(() => projects.filter(({ id }) => was?.projects.includes(id)).map(({ id }) => id));
  const [repositories, setRepositories] = useState(was?.repositories.join(', ') ?? '');
  const [budget, setBudget] = useState(was ? was.budget : 0.05);
  /** In days; null: never. `kept`: at the time it has. */
  const [end, setEnd] = useState<number | null | 'kept'>(was ? (was.endsAt === null ? null : 'kept') : 90);
  const [wait, setWait] = useState(was?.waitMinutes ?? 60);
  const [free, setFree] = useState(was?.free ?? false);
  const [push, setPush] = useState(was?.push ?? false);
  const [trouble, setTrouble] = useState(isAnew ? t('desk.why.changed') : null);

  const named = repositories.split(/[\s,]+/).filter(Boolean);
  const keep = async () => {
    setTrouble(null);
    const body = { name: name.trim(), projects: chosen, repositories: named, budget, waitMinutes: wait, free, push, endsAt: end === 'kept' ? was!.endsAt : end && Date.now() + end * day };
    const failed = (error: Error) => (error instanceof Refused && error.code === 'changed' ? onChanged?.() : setTrouble(error.message));
    if (was) await ask(KeySchema, `/api/keys/${encodeURIComponent(was.id)}`, { method: 'POST', body: { ...body, version: was.version } }).then(() => onKept(), failed);
    else await ask(MadeSchema, '/api/keys', { method: 'POST', body }).then(onKept, failed);
  };
  const left = projects.filter(({ id, missing }) => !missing && !chosen.includes(id));
  const endOf = (one: typeof end) => (one === 'kept' ? moment(was!.endsAt!) : one === null ? t('settings.api.noEnd') : t('settings.api.days', { count: one }));
  return (
    <Form
      act={t(was ? 'desk.edit.save' : 'settings.api.make')} off={name.trim() === '' || chosen.length + named.length === 0} onDo={keep} onLeave={onLeave}
      trouble={trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{t(was ? 'settings.notSaved' : 'settings.api.notMade', { why: trouble })}</Notice>}
    >
      <Field look="row" label={t('settings.api.label')} value={name} onChange={setName} />
      <Line name={t('settings.api.projects')} note={t('settings.api.projectsNote')}>
        {left.length > 0 && <ProjectPicker button={<Button opens label={t('settings.api.choose')} />} only={(one) => left.includes(one)} onPick={(id) => setChosen((now) => [...now, id])} />}
      </Line>
      {projects.filter(({ id }) => chosen.includes(id)).map(({ id, name: label, path, ...more }) => (
        <Line key={id} lead={<ProjectMark of={{ id, name: label, ...more }} />} name={<bdi>{label}</bdi>} note={<bdi>{path}</bdi>}>
          <Button kind="bare" label={t('settings.api.leaveOut')} hint={t('settings.api.leaveOutOf', { project: label })} onPress={() => setChosen((now) => now.filter((one) => one !== id))} />
        </Line>
      ))}
      <Field look="row" label={t('settings.api.repositories')} note={t('settings.api.repositoriesNote')} value={repositories} onChange={setRepositories} />
      <Line name={t('settings.api.budget')} note={t('settings.api.budgetNote')}>
        <CapMenu none={t('settings.api.noBudget')} value={budget} onChange={setBudget} />
      </Line>
      <Line name={t('settings.api.end')} note={was?.over && was.endsAt !== null && t('settings.api.ended', { time: moment(was.endsAt) })}>
        <Menu button={<Button opens label={endOf(end)} />} items={[...(was && was.endsAt !== null ? ['kept' as const] : []), 30, 90, null].map((one) => ({ label: endOf(one), on: one === end, onPress: () => setEnd(one) }))} />
      </Line>
      <Line name={t('settings.api.wait')} note={t('settings.api.waitNote')}>
        <Choice name={t('settings.api.wait')} value={String(wait)} onChange={(minutes) => setWait(Number(minutes))} options={[...new Set([...waits, wait])].map((minutes) => ({ value: String(minutes), label: duration(minutes * 60_000) }))} />
      </Line>
      <div className="leaf-switch"><Switch label={t('settings.api.push')} hint={t('settings.api.pushNote')} on={push} onChange={setPush} /></div>
      <div className="leaf-switch"><Switch label={t('settings.api.free')} hint={t('settings.api.freeNote')} on={free} onChange={setFree} /></div>
      {was && <p className="leaf-sum">{t('settings.api.changeNote')}</p>}
    </Form>
  );
}

function KeyLine({ itsKey, known, onChange, onTake }: { itsKey: Key; known: ProjectLine[]; onChange: () => void; onTake: () => void }) {
  const { name, budget, endsAt, usedAt, free, push, over } = itsKey;
  const places = placesOf(itsKey, known);
  const its = [
    budget !== null && t('settings.api.ofWeek', { share: share(budget) }),
    endsAt !== null && t(over ? 'settings.api.ended' : 'settings.api.until', { time: moment(endsAt) }),
    push && t('settings.api.isPush'),
    free && t('settings.api.isFree'),
    usedAt === null ? t('settings.api.unused') : t('settings.api.lastUsed', { time: moment(usedAt) }),
  ];
  return (
    <Line lead={<KeyRound />} name={<bdi>{name}</bdi>} note={<><bdi>{places.length > 0 ? places : t('settings.api.noPlace')}</bdi><br />{facts(...its)}</>}>
      <Menu
        button={<Button kind="bare" icon={Ellipsis} hint={t('desk.more', { name })} />}
        items={[{ label: t('settings.webhooks.change'), icon: Pencil, onPress: onChange }, 'line', { label: t('settings.api.take'), icon: Undo2, danger: true, onPress: onTake }]}
      />
    </Line>
  );
}

/** The form is gone with the button that was pressed: who uses the keyboard goes on at what came of it. */
const focusOn = (place: HTMLElement | null) => place?.focus();

const GuideSchema = z.object({ text: z.string() });
/** `docs/api.md` as it belongs to this core. */
function Guide() {
  const { value, error, again } = useAsked(GuideSchema, '/api/keys/guide');
  if (error && !value) return <Notice level="trouble">{t('settings.api.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>;
  return value && <div className="wrote" lang="en"><Prose fromFile text={value.text.replace(/^# .*\n/, '')} /></div>;
}

/** Keys with which other programs begin goals here. */
export function Keys() {
  const { value: keys, error, again } = useAsked(KeysSchema, '/api/keys');
  const { projects } = useLists();
  /** The one that is changed, as it was when its form was opened. */
  const [open, setOpen] = useState<{ key: Key; isAnew: boolean } | 'new' | null>(null);
  const [made, setMade] = useState<Made | null>(null);
  const [taking, setTaking] = useState<Key | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [isReading, setReading] = useState(false);
  const take = async () => {
    setTrouble(null);
    await ask(z.unknown(), `/api/keys/${encodeURIComponent(taking!.id)}`, { method: 'DELETE' }).then(
      () => { if (made?.key.id === taking!.id) setMade(null); },
      (failed: Error) => setTrouble(failed.message),
    );
    setTaking(null);
    again();
  };
  /** The list may be old, and what somebody took out of the key since is not to come back. Where it cannot be read again the core refuses that. */
  const change = async (id: string, isAnew = false) => {
    const now = (await ask(KeysSchema, '/api/keys').catch(() => keys))?.find((one) => one.id === id);
    setOpen(now ? { key: now, isAnew } : null);
    again();
  };
  const kept = (one?: Made) => { if (one) setMade(one); setOpen(null); again(); };
  const shown = made ? (keys?.find(({ id }) => id === made.key.id) ?? made.key) : keys?.find(({ over }) => !over);
  const example = shown ? exampleFor(shown, projects, made?.secret ?? 'ct_…') : null;
  return (
    <Leaf name={t('settings.api.name')} note={t('settings.api.note')}>
      <Part
        name={t('settings.api.list')} onAdd={keys !== null && (() => setOpen('new'))} none={keys?.length === 0 && t('settings.api.none')}
        form={made ? (
          <div ref={focusOn} tabIndex={-1}>
            <Line name={t('settings.api.made', { key: made.key.name })} note={t('settings.api.once')} />
            <Code text={made.secret} />
            <div className="leaf-acts"><Button label={t('settings.api.kept')} onPress={() => setMade(null)} /></div>
          </div>
        ) : open === 'new' && <KeyForm onKept={kept} onLeave={() => setOpen(null)} />}
      >
        {error && !keys && <Notice level="trouble">{t('settings.api.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>}
        {keys?.map((key) => (open !== null && open !== 'new' && open.key.id === key.id ? (
          <KeyForm key={`${key.id} ${open.key.version}`} was={open.key} isAnew={open.isAnew} onKept={kept} onChanged={() => change(key.id, true)} onLeave={() => setOpen(null)} />
        ) : <KeyLine key={key.id} itsKey={key} known={projects} onChange={() => change(key.id)} onTake={() => setTaking(key)} />))}
        {trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{t('settings.api.notTaken', { why: trouble })}</Notice>}
      </Part>
      {example && (
        <Part name={t('settings.api.example')} note={t('settings.api.exampleNote')}>
          {!made && <p className="leaf-words">{t('settings.api.exampleKey')}</p>}
          <Code text={example} />
        </Part>
      )}
      <Fold name={t('settings.api.guide')} open={isReading} onOpen={setReading}><Guide /></Fold>
      <Dialog
        name={t('settings.api.takeAsk', { key: taking?.name ?? '' })}
        open={taking !== null}
        onClose={() => setTaking(null)}
        answers={<><Button label={t('settings.api.takeNo')} onPress={() => setTaking(null)} /><Button label={t('settings.api.takeYes')} onPress={take} /></>}
      >
        <p>{t('settings.api.takeWhat')}</p>
      </Dialog>
    </Leaf>
  );
}
