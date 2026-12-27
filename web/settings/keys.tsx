import { KeyRound } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { z } from 'zod';
import type { ProjectLine } from '../../protocol/wire.ts';
import { Prose } from '../chat/markdown.tsx';
import { ask } from '../live/ask.ts';
import { useAsked } from '../live/use-asked.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Code } from '../parts/code.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Field } from '../parts/field.tsx';
import { Fold } from '../parts/fold.tsx';
import { Notice } from '../parts/notice.tsx';
import { ProjectMark, ProjectName } from '../parts/project-mark.tsx';
import { ProjectPicker } from '../list/project-picker.tsx';
import { Switch } from '../parts/switch.tsx';
import { duration, facts, moment, share, t } from '../words/words.ts';
import { endOf, nextStep } from './caps.ts';
import { Leaf, Line, Part, Stepper } from './pieces.tsx';

const KeySchema = z.object({
  id: z.string(), name: z.string(), projects: z.array(z.string()), repositories: z.array(z.string()), budget: z.number().nullable(), waitMinutes: z.number(), free: z.boolean(), push: z.boolean(),
  endsAt: z.number().nullable(), usedAt: z.number().nullable(), over: z.boolean(),
});
type Key = z.infer<typeof KeySchema>;
const MadeSchema = z.object({ key: KeySchema, secret: z.string() });
type Made = z.infer<typeof MadeSchema>;

const day = 24 * 60 * 60_000;
const ends = ['30', '90', 'never'] as const;
const waits = ['60', '480', '1440'] as const;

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

function NewKey({ onMade, onClose }: { onMade: (made: Made) => void; onClose: () => void }) {
  const { projects } = useLists();
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [repositories, setRepositories] = useState('');
  const [budget, setBudget] = useState<number | null>(0.05);
  const [end, setEnd] = useState<(typeof ends)[number]>('90');
  const [wait, setWait] = useState<(typeof waits)[number]>('60');
  const [free, setFree] = useState(false);
  const [push, setPush] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [isMaking, setMaking] = useState(false);

  const named = repositories.split(/[\s,]+/).filter(Boolean);
  const isWhole = name.trim() !== '' && chosen.length + named.length > 0;
  const make = async () => {
    if (!isWhole || isMaking) return;
    setMaking(true);
    setTrouble(null);
    const body = { name: name.trim(), projects: chosen, repositories: named, budget, waitMinutes: Number(wait), free, push, endsAt: end === 'never' ? null : Date.now() + Number(end) * day };
    await ask(MadeSchema, '/api/keys', { method: 'POST', body }).then(onMade, (error: Error) => {
      setTrouble(error.message);
      setMaking(false);
    });
  };
  const left = projects.filter(({ id, missing }) => !missing && !chosen.includes(id));
  return (
    <Part name={t('settings.api.new')}>
      <form onSubmit={(event) => { event.preventDefault(); void make(); }}>
        <div className="leaf-text"><Field label={t('settings.api.label')} value={name} onChange={setName} /></div>
        <Line name={t('settings.api.projects')} note={t('settings.api.projectsNote')}>
          {left.length > 0 && <ProjectPicker button={<Button opens label={t('settings.api.choose')} />} only={(one) => left.includes(one)} onPick={(id) => setChosen((now) => [...now, id])} />}
        </Line>
        {projects.filter(({ id }) => chosen.includes(id)).map(({ id, name: label, path, ...more }) => (
          <Line key={id} lead={<ProjectMark of={{ id, name: label, ...more }} />} name={<bdi>{label}</bdi>} note={<bdi>{path}</bdi>}>
            <Button kind="bare" label={t('settings.api.leaveOut')} hint={t('settings.api.leaveOutOf', { project: label })} onPress={() => setChosen((now) => now.filter((one) => one !== id))} />
          </Line>
        ))}
        <div className="leaf-text">
          <Field label={t('settings.api.repositories')} value={repositories} onChange={setRepositories} />
          <small>{t('settings.api.repositoriesNote')}</small>
        </div>
        <Line name={t('settings.api.budget')} note={t('settings.api.budgetNote')}>
          <Stepper name={t('settings.api.budget')} text={budget === null ? t('settings.api.noBudget') : share(budget)} end={endOf(budget)} onStep={(by) => setBudget((now) => nextStep(now, by))} />
        </Line>
        <Line name={t('settings.api.end')}>
          <Choice name={t('settings.api.end')} value={end} onChange={setEnd} options={ends.map((value) => ({ value, label: value === 'never' ? t('settings.api.noEnd') : t('settings.api.days', { count: Number(value) }) }))} />
        </Line>
        <Line name={t('settings.api.wait')} note={t('settings.api.waitNote')}>
          <Choice name={t('settings.api.wait')} value={wait} onChange={setWait} options={waits.map((value) => ({ value, label: duration(Number(value) * 60_000) }))} />
        </Line>
        <div className="leaf-switch"><Switch label={t('settings.api.push')} hint={t('settings.api.pushNote')} on={push} onChange={setPush} /></div>
        <div className="leaf-switch"><Switch label={t('settings.api.free')} hint={t('settings.api.freeNote')} on={free} onChange={setFree} /></div>
        {trouble && <Notice level="trouble">{t('settings.api.notMade', { why: trouble })}</Notice>}
        <div className="leaf-acts">
          <Button label={t('settings.api.make')} off={!isWhole} onPress={make} />
          <Button kind="bare" label={t('settings.api.close')} onPress={onClose} />
        </div>
        {/* Enter in a field sends only a form that has a button to send with. */}
        <input type="submit" hidden />
      </form>
    </Part>
  );
}

function KeyLine({ itsKey, known, onTake }: { itsKey: Key; known: ProjectLine[]; onTake: () => void }) {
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
      <Button kind="bare" label={t('settings.api.take')} hint={t('settings.api.takeOf', { key: name })} onPress={onTake} />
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
  return value && <div className="leaf-text wrote" lang="en"><Prose fromFile text={value.text.replace(/^# .*\n/, '')} /></div>;
}

/** Keys with which other programs begin goals here. */
export function Keys() {
  const { value: keys, error, again } = useAsked(z.array(KeySchema), '/api/keys');
  const { projects } = useLists();
  const [isNew, setNew] = useState(false);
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
  const shown = made?.key ?? keys?.find(({ over }) => !over);
  const example = shown ? exampleFor(shown, projects, made?.secret ?? 'ct_…') : null;
  return (
    <Leaf name={t('settings.api.name')} note={t('settings.api.note')}>
      <Part name={t('settings.api.list')}>
        {error && !keys && <Notice level="trouble">{t('settings.api.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>}
        {trouble && <Notice level="trouble">{t('settings.api.notTaken', { why: trouble })}</Notice>}
        {keys?.length === 0 && <p className="leaf-words">{t('settings.api.none')}</p>}
        {keys?.map((key) => <KeyLine key={key.id} itsKey={key} known={projects} onTake={() => setTaking(key)} />)}
        {keys && !isNew && <div className="leaf-acts"><Button label={t('settings.api.add')} onPress={() => setNew(true)} /></div>}
      </Part>
      {made && (
        <div ref={focusOn} tabIndex={-1}>
          <Part name={t('settings.api.made', { key: made.key.name })}>
            <p className="leaf-words">{t('settings.api.once')}</p>
            <Code text={made.secret} />
            <div className="leaf-acts"><Button label={t('settings.api.kept')} onPress={() => setMade(null)} /></div>
          </Part>
        </div>
      )}
      {isNew && <NewKey onClose={() => setNew(false)} onMade={(key) => { setMade(key); setNew(false); again(); }} />}
      {example && (
        <Part name={t('settings.api.example')}>
          <p className="leaf-words">{t('settings.api.exampleNote')}{!made && ` ${t('settings.api.exampleKey')}`}</p>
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
