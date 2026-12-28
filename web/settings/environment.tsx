import { Ellipsis } from 'lucide-react';
import { useState } from 'react';
import { EnvironmentFileSchema, EnvironmentSchema, type EnvironmentAnswer, type EnvironmentFile, type EnvironmentWish } from '../../protocol/more-settings.ts';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Field } from '../parts/field.tsx';
import { Menu } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { Switch } from '../parts/switch.tsx';
import { facts, t } from '../words/words.ts';
import { Line, Part, useAttempt } from './pieces.tsx';

type Of = { project: string } | { agent: string };
const where = '/api/settings/environment';
const wordOf = { new: 'settings.env.state.new', other: 'settings.env.state.replaces', same: 'settings.env.state.same', refused: 'settings.env.state.refused' } as const;
const named = (of: Of) => new URLSearchParams(of).toString();

/** One name with its value: a new one, or another value for one that is there. What was typed is forgotten once it is kept. */
function Pair({ name: given, taken = [], onKeep, onLeave }: { name?: string; /** Names that are there: their value would be replaced. */ taken?: string[]; onKeep: (name: string, value: string) => Promise<boolean>; onLeave?: () => void }) {
  const [name, setName] = useState(given ?? '');
  const [value, setValue] = useState('');
  const isWhole = name.trim() !== '' && (value !== '' || given === undefined);
  async function keep(): Promise<void> {
    if (!isWhole || !(await onKeep(name.trim(), value))) return;
    setName('');
    setValue('');
    onLeave?.();
  }
  return (
    <form className="leaf-text env-pair" onSubmit={(event) => { event.preventDefault(); void keep(); }}>
      {given === undefined && <Field label={t('settings.env.key')} value={name} onChange={setName} />}
      <Field label={given === undefined ? t('settings.env.value') : t('settings.env.newValue', { name: given })} kind="password" value={value} onChange={setValue} />
      <div>
        <Button label={t(given !== undefined ? 'settings.env.save' : taken.includes(name.trim()) ? 'settings.env.replace' : 'settings.env.add')} off={!isWhole} onPress={keep} />
        {onLeave && <Button kind="bare" label={t('settings.env.cancel')} onPress={onLeave} />}
      </div>
      <input type="submit" hidden />
    </form>
  );
}

/** What stands in a `.env`, before any of it is taken. New ones are chosen; one that would replace something waits for a hand. */
function Taking({ project, file, onTaken, onLeave }: { project: string; file: string; onTaken: (answer: EnvironmentAnswer) => void; onLeave: () => void }) {
  const { value, error } = useAnswer(EnvironmentFileSchema, `${where}/file?${new URLSearchParams({ project, file })}`);
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const { trouble, attempt } = useAttempt();
  if (!value) return error && <Notice level="trouble" onClose={onLeave}>{error.message}</Notice>;
  const isChosen = ({ name, state, pays }: EnvironmentFile['rows'][number]) => chosen[name] ?? (state === 'new' && !pays);
  const canCome = value.rows.filter(({ state }) => state === 'new' || state === 'other');
  const take = canCome.filter(isChosen).map(({ name }) => name);
  return (
    <div className="env-taking">
      <p className="leaf-words">{value.rows.length > 0 ? t('settings.env.takeNote', { file }) : t('settings.env.empty', { file })}</p>
      {value.rows.map((row) => {
        const { name, shown, state, pays } = row;
        const canTake = state === 'new' || state === 'other';
        const note = facts(shown, t(wordOf[state]), pays && t('settings.env.pays'));
        return (
          <div key={name} className="leaf-switch">
            <Switch label={name} hint={note} on={canTake && isChosen(row)} off={canTake ? undefined : t(wordOf[state])} onChange={(on) => setChosen({ ...chosen, [name]: on })} />
          </div>
        );
      })}
      <div className="leaf-acts">
        {canCome.length > 0 && <Button label={t('settings.env.takeThem', { count: take.length })} off={take.length === 0} onPress={async () => void (await attempt(async () => onTaken(await ask(EnvironmentSchema, `${where}/file`, { method: 'POST', body: { project, file, take } }))))} />}
        <Button kind="bare" label={t('settings.env.cancel')} onPress={onLeave} />
      </div>
      {trouble}
    </div>
  );
}

function Arguments({ args, onKeep }: { args: string[]; onKeep: (args: string[]) => Promise<boolean> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? args.join('\n');
  const wanted = text.split('\n').map((line) => line.trim()).filter(Boolean);
  return (
    <form className="leaf-text" onSubmit={(event) => event.preventDefault()}>
      <label className="env-args">
        <span>{t('settings.env.args')}</span>
        <textarea rows={Math.max(2, Math.min(8, text.split('\n').length))} value={text} spellCheck={false} autoCapitalize="off" autoComplete="off" dir="ltr" onChange={(event) => setDraft(event.target.value)} />
      </label>
      <small>{t('settings.env.argsNote')}</small>
      {draft !== null && wanted.join('\n') !== args.join('\n') && <Button label={t('settings.env.argsKeep')} onPress={async () => { if (await onKeep(wanted)) setDraft(null); }} />}
    </form>
  );
}

/** Names and values laid over the person's shell, for one agent or one project. No value ever comes back here. */
export function EnvironmentPart({ of }: { of: Of }) {
  const address = `${where}?${named(of)}`;
  const { value, error, again } = useAnswer(EnvironmentSchema, address);
  const [changing, setChanging] = useState<string | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [going, setGoing] = useState<string | null>(null);
  /** Only a change makes the chats that are loaded lag behind. */
  const [hasChanged, setChanged] = useState(false);
  const { trouble, attempt } = useAttempt();
  const take = (answer: EnvironmentAnswer) => {
    putAnswer(address, answer);
    setChanged(true);
  };
  const change = (wish: EnvironmentWish) => attempt(async () => take(await ask(EnvironmentSchema, where, { method: 'POST', body: { ...of, ...wish } })));
  const isProject = 'project' in of;
  return (
    <Part name={t('settings.env.name')}>
      <p className="leaf-words">{t(isProject ? 'settings.env.ofProject' : 'settings.env.ofAgent')}</p>
      {error && !value && <Notice level="trouble">{t('settings.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>}
      {value && (
        <>
          {value.byKey && (
            <div className="leaf-switch">
              <Switch
                label={t('settings.env.byKey')} hint={value.byKey.found && !value.byKey.on ? t('settings.env.byKeyLeftOut', { name: value.byKey.found }) : t('settings.env.byKeyNote')}
                on={value.byKey.on} onChange={(on) => void change({ set: { [value.byKey!.name]: on ? '1' : '0' } })}
              />
            </div>
          )}
          {value.names.length === 0 && <p className="leaf-sum">{t('settings.env.none')}</p>}
          {value.names.map(({ name, shown, pays, lost }) => (
            <div key={name}>
              <Line name={<bdi dir="ltr"><code>{name}</code></bdi>} note={lost ? t('settings.env.lost') : <><bdi dir="ltr">{shown}</bdi>{pays && `, ${t('settings.env.pays')}`}</>}>
                <Menu
                  button={<Button icon={Ellipsis} hint={t('settings.env.of', { name })} />}
                  items={[{ label: t('settings.env.change'), onPress: () => setChanging(name) }, { label: t('settings.env.removeIt'), danger: true, onPress: () => (lost ? void change({ remove: [name] }) : setGoing(name)) }]}
                />
              </Line>
              {changing === name && <Pair name={name} onKeep={(_, next) => change({ set: { [name]: next } })} onLeave={() => setChanging(null)} />}
            </div>
          ))}
          <Pair taken={value.names.map(({ name }) => name)} onKeep={(name, next) => change({ set: { [name]: next } })} />
          {isProject && file === null && value.files.length > 0 && <div className="leaf-acts">{value.files.map((one) => <Button key={one} kind="bare" label={t('settings.env.take', { file: one })} onPress={() => setFile(one)} />)}</div>}
          {isProject && file !== null && <Taking project={of.project} file={file} onLeave={() => setFile(null)} onTaken={(answer) => { take(answer); setFile(null); }} />}
          {value.args && <Arguments args={value.args} onKeep={(args) => change({ args })} />}
          {trouble}
          <p className="leaf-sum">{t('settings.env.hidden')}. {hasChanged && value.living > 0 ? t('settings.env.living', { count: value.living }) : t('settings.env.holds')}</p>
          <Dialog
            name={t('settings.env.removeAsk', { name: going ?? '' })} open={going !== null} onClose={() => setGoing(null)}
            answers={<><Button label={t('panel.no')} onPress={() => setGoing(null)} /><Button label={t('settings.env.removeIt')} onPress={async () => { setGoing(null); await change({ remove: [going!] }); }} /></>}
          >
            <p>{t('settings.env.removeWhy')}</p>
          </Dialog>
        </>
      )}
    </Part>
  );
}
