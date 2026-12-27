import { isAppKey } from '../../frame/keys.ts';
import { Pencil, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';
import { browserKeys, hides, hidesInWords, isFreeKey, ourKeys, QuickCommandLineSchema, QuickPromptLineSchema, type QuickCommandLine, type QuickPromptLine } from '../../../protocol/agent-files.ts';
import { visible } from '../../../protocol/visible.ts';
import { Button } from '../../parts/button.tsx';
import { Choice } from '../../parts/choice.tsx';
import { Field } from '../../parts/field.tsx';
import { Notice } from '../../parts/notice.tsx';
import { Switch } from '../../parts/switch.tsx';
import { shortcutOf, shownKey, signed } from '../../shells/quick.ts';
import { t } from '../../words/words.ts';
import { Line, useScope } from '../pieces.tsx';
import { useDesk } from './ask.ts';
import { Lines, Loaded, Outer, tellGone, useDeskAct } from './shared.tsx';
import '../shortcuts.css';

/** A line for a shell, or words for the chat. They stand in two lists of one file, and share their keys. */
type One = { is: 'command'; line: QuickCommandLine } | { is: 'prompt'; line: QuickPromptLine };
const textOf = (one: One) => (one.is === 'command' ? one.line.command : one.line.prompt);
const keyOf = ({ is, line }: One) => `${is} ${line.name}`;
/** What the core is told of one of them. */
const wishOf = (is: One['is'], was: One | null, next: object | null) => ({ was: was && { name: was.line.name, version: was.line.version }, [is]: next });

/** The commands of a project, or for all of them the person's own, a press away from every chat. */
export function QuickCommands() {
  const [scope] = useScope();
  return <List key={scope} isOwn={scope === null} />;
}

function List({ isOwn }: { isOwn: boolean }) {
  const commands = useDesk('commands', z.array(QuickCommandLineSchema));
  const prompts = useDesk('prompts', z.array(QuickPromptLineSchema));
  const { project, act, trouble } = useDeskAct();
  /** The one that is changed, by its key; '' is a new one. */
  const [open, setOpen] = useState<string | null>(null);

  async function remove(one: One): Promise<void> {
    const { version, ...line } = one.line;
    if (await act(z.unknown(), `${one.is}s`, wishOf(one.is, one, null))) tellGone(z.unknown(), line.name, `${one.is}s`, { project, ...wishOf(one.is, null, line) });
  }
  return (
    <Outer name={t('desk.commands.name')} note={t(isOwn ? 'desk.commands.noteOwn' : 'desk.commands.note')} make={<Button icon={Plus} label={t('desk.add')} off={open === ''} onPress={() => setOpen('')} />}>
      {trouble}
      <Loaded answer={commands}>
        {(lines) => {
          const all: One[] = [...(prompts.value ?? []).map((line) => ({ is: 'prompt', line }) as const), ...lines.map((line) => ({ is: 'command', line }) as const)];
          return (
            <section className="leaf-part">
              {open === '' && <CommandForm all={all} isOwn={isOwn} onDone={() => setOpen(null)} />}
              {all.length === 0 && open === null && <p className="desk-empty">{t(isOwn ? 'desk.commands.noneOwn' : 'desk.commands.none')}</p>}
              {all.map((one) => (open === keyOf(one) ? <CommandForm key={keyOf(one)} all={all} was={one} isOwn={isOwn} onDone={() => setOpen(null)} /> : (
                <Line key={keyOf(one)} name={<bdi>{one.line.name}</bdi>} note={one.is === 'command' ? <code dir="ltr">{visible(one.line.command)}</code> : <bdi>{visible(one.line.prompt)}</bdi>}>
                  {one.is === 'prompt' && <small>{t(one.line.send ? 'desk.prompts.sent' : 'desk.prompts.put')}</small>}
                  {one.line.shortcut && <kbd>{shownKey(one.line.shortcut)}</kbd>}
                  <Button kind="bare" icon={Pencil} hint={t('desk.commands.change', { name: one.line.name })} onPress={() => setOpen(keyOf(one))} />
                  <Button kind="bare" icon={Trash2} hint={t('desk.commands.remove', { name: one.line.name })} onPress={() => remove(one)} />
                </Line>
              )))}
              {all.length > 0 && <p className="leaf-sum">{t(isOwn ? 'desk.commands.fileOwn' : 'desk.commands.file')}</p>}
            </section>
          );
        }}
      </Loaded>
    </Outer>
  );
}

const isOurs = (shortcut: string) => ourKeys.has(shortcut) || isAppKey(signed(shortcut));

/** `isOwn`: the person's own. One of a project may lie on no key that means something already: it comes to others with the folder. */
function CommandForm({ all, was, isOwn, onDone }: { all: One[]; was?: One; isOwn: boolean; onDone: () => void }) {
  const [is, setIs] = useState<One['is']>(was?.is ?? 'command');
  const [name, setName] = useState(was?.line.name ?? '');
  const [text, setText] = useState(was ? textOf(was) : '');
  const [sends, setSends] = useState(was?.is === 'prompt' && was.line.send === true);
  const [shortcut, setShortcut] = useState(was?.line.shortcut);
  const [isTaking, setTaking] = useState(false);
  const { act, trouble } = useDeskAct();
  const others = all.filter((one) => !was || keyOf(one) !== keyOf(was));
  const isTaken = others.some((one) => one.is === is && one.line.name === name.trim());
  // A command goes into one line of a shell.
  const isHiding = hides.test(name.trim()) || (is === 'command' ? hides : hidesInWords).test(text.trim());
  const taker = shortcut && others.find((one) => one.line.shortcut === shortcut)?.line.name;
  const isBarred = shortcut !== undefined && (isOurs(shortcut) || (!isOwn && !isFreeKey(shortcut)));
  const isWhole = name.trim() !== '' && text.trim() !== '' && !isTaken && !isHiding && !taker && !isBarred;

  async function save(): Promise<void> {
    if (!isWhole) return;
    const next = { name: name.trim(), ...(is === 'command' ? { command: text.trim() } : { prompt: text.trim(), ...(sends && { send: true }) }), ...(shortcut && { shortcut }) };
    if (await act(z.unknown(), `${is}s`, wishOf(is, was ?? null, next))) onDone();
  }
  return (
    <form className="desk-form framed" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      {!was && <Choice<One['is']> name={t('desk.prompts.kind')} value={is} onChange={setIs} options={[{ value: 'command', label: t('desk.prompts.isCommand') }, { value: 'prompt', label: t('desk.prompts.isWords') }]} />}
      <Field label={t('desk.field.name')} value={name} onChange={setName} wrong={isTaken ? t('desk.commands.taken') : undefined} />
      <Lines
        key={is} label={t(is === 'command' ? 'desk.commands.command' : 'desk.prompts.words')} rows={is === 'command' ? 2 : 4} code={is === 'command'} value={text} onChange={setText}
        wrong={isHiding ? t(is === 'command' ? 'desk.commands.oneLine' : 'desk.prompts.hidden') : undefined}
      />
      {is === 'prompt' && <Switch label={t('desk.prompts.send')} hint={t(isOwn ? 'desk.prompts.sendNote' : 'desk.prompts.sendNoteOf')} on={sends} onChange={setSends} />}
      <Line name={t('desk.commands.key')} note={t('desk.commands.keyNote')}>
        <button
          type="button" className="key-field" aria-label={shortcut ? t('desk.commands.keyIs', { key: shownKey(shortcut) }) : t('desk.commands.press')} aria-pressed={isTaking}
          // Safari gives no focus to a button that is pressed.
          onClick={({ currentTarget }) => { currentTarget.focus(); setTaking(true); }}
          onBlur={() => setTaking(false)}
          onKeyDown={(event) => {
            // Whoever only comes by on the way through the form presses keys that mean something else.
            if (!isTaking) return;
            // It ends the taking of a key, and nothing else.
            if (event.key === 'Escape') {
              event.preventDefault();
              return event.currentTarget.blur();
            }
            const pressed = shortcutOf(event.nativeEvent);
            if (!pressed) return;
            event.preventDefault();
            event.stopPropagation();
            setShortcut(pressed);
            setTaking(false);
          }}
        >
          {shortcut && !isTaking ? <kbd>{shownKey(shortcut)}</kbd> : t('desk.commands.press')}
        </button>
        {shortcut && <Button kind="bare" icon={X} hint={t('desk.commands.noKey')} onPress={() => setShortcut(undefined)} />}
      </Line>
      {shortcut && (taker || isBarred || browserKeys.has(shortcut)) && (
        <Notice level="info">{taker ? t('desk.commands.keyTaken', { name: taker }) : t(isOurs(shortcut) ? 'desk.commands.keyOurs' : isBarred ? 'desk.commands.keyKnown' : 'desk.commands.keyBrowser', { key: shownKey(shortcut) })}</Notice>
      )}
      {trouble}
      <div className="leaf-acts">
        <Button kind="main" label={t('desk.edit.save')} off={!isWhole} onPress={save} />
        <Button kind="bare" label={t('desk.cancel')} onPress={onDone} />
      </div>
      <input type="submit" hidden />
    </form>
  );
}
