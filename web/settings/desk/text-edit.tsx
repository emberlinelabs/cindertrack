import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { z } from 'zod';
import { TextSchema } from '../../../protocol/agent-files.ts';
import { DiffView } from '../../chat/diff-view.tsx';
import type { Editor } from '../../files/editor.ts';
import { late } from '../../frame/late.ts';
import { keptNow, useKept } from '../../frame/kept.ts';
import { useKey } from '../../frame/keys.ts';
import { Refused } from '../../live/connection.ts';
import { Button } from '../../parts/button.tsx';
import { Notice } from '../../parts/notice.tsx';
import { t } from '../../words/words.ts';
import { useScope } from '../pieces.tsx';
import { askDesk, tellDesk, useShort, whyOf } from './ask.ts';
import { differenceOf } from '../../../protocol/two-texts.ts';
import '../../files/editor.css';

/** A state of the file: its words, and the version they are; null: there is no file. */
interface State { text: string; version: string | null }
const nothing: State = { text: '', version: null };
const isCode = (error: unknown, code: string) => error instanceof Refused && error.code === code;

/**
 * One text of an agent, to be read and written. It is saved when the person says so, not by itself: an agent that starts reads what stands there.
 * What was written and not saved stays when one leaves the page. `mayBeNew`: a file that is not there is an empty one.
 */
export function TextEdit(of: TextOf) {
  // Another file is another editor: the words of one are never kept as those of the next.
  return <OneText key={of.path} {...of} />;
}
interface TextOf { path: string; mayBeNew?: boolean; /** Left out: it is a file of an agent. */ keeper?: Keeper }
/** Who reads and writes a text that came with the app. `write` with null: the original again. */
interface Mine { text: string; to: 'theirs' | 'original' }
interface Keeper { isOriginal: boolean; read(): Promise<State>; write(version: string | null, text: string | null): Promise<State> }

function OneText({ path, mayBeNew = false, keeper }: TextOf) {
  const [project] = useScope();
  const short = useShort();
  /** Written and not saved, with the version it stands on. */
  const [draft, keepDraft] = useKept<State | null>(`desk draft ${path}`, null);
  const draftNow = () => keptNow<State | null>(`desk draft ${path}`, null);
  const [first, setFirst] = useState<State | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [isEdited, showEdited] = useState(false);
  /** The same, for what goes on after an answer: something may have been typed meanwhile. */
  const edited = useRef(false);
  const setEdited = (is: boolean) => showEdited((edited.current = is));
  const [isSaved, setSaved] = useState(false);
  /** Somebody else has written meanwhile, and there are words of the person's own. */
  const [theirs, setTheirs] = useState<State | null>(null);
  /** The person's own words that gave way to theirs, or to the original. */
  const [mine, setMine] = useKept<Mine | null>(`desk mine ${path}`, null);
  const mineNow = () => keptNow<Mine | null>(`desk mine ${path}`, null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const place = useRef<HTMLDivElement>(null);
  const editor = useRef<Editor | null>(null);
  const base = useRef<string | null>(null);

  /** Around the words of a skill the core leaves out what is empty. */
  const isSame = (one: string, other: string) => (keeper ? one.trim() === other.trim() : one === other);
  const read = async (): Promise<State> => {
    try {
      return await (keeper ? keeper.read() : askDesk(TextSchema, 'text', project, { path }));
    } catch (error) {
      if (isCode(error, 'not-found') && (mayBeNew || first)) return nothing;
      throw error;
    }
  };
  const load = () => {
    setFailed(null);
    return read().then(setFirst, (error) => setFailed(whyOf(error)));
  };
  const loadFirst = useEffectEvent(load);
  useEffect(() => void loadFirst(), [path]);

  const begin = useEffectEvent(async (isMeant: () => boolean) => {
    const [{ createEditor }, { editorLook }] = await late(() => Promise.all([import('../../files/editor.ts'), import('../../files/editor-look.ts')]));
    if (!isMeant()) return;
    const now = first!;
    // The same words: they were saved while the page was being left.
    const own = draft && isSame(draft.text, now.text) ? null : draft;
    base.current = own ? own.version : now.version;
    editor.current = createEditor({
      path, text: own?.text ?? now.text, wrap: true, look: editorLook(() => {}),
      changed() {
        setEdited(true);
        setSaved(false);
      },
    });
    place.current!.append(editor.current.dom);
    setEdited(own !== null);
    if (own && own.version !== now.version) setTheirs(now);
  });
  const end = useEffectEvent(() => {
    if (editor.current) keepDraft(edited.current ? { text: editor.current.text(), version: base.current } : null);
    // Whoever comes back finds what is there then, and that may be the original no more.
    const own = mineNow();
    if (own) setMine({ ...own, to: 'theirs' });
    editor.current?.end();
    editor.current?.dom.remove();
    editor.current = null;
  });
  useEffect(() => {
    if (!first) return;
    let isMeant = true;
    void begin(() => isMeant);
    return () => {
      isMeant = false;
      end();
    };
  }, [first]);

  /** An agent may have written while the window was away. */
  const lookAgain = useEffectEvent(async () => {
    await saving.current;
    const before = base.current;
    const now = await read().catch(() => null);
    // Saved meanwhile: what was read may be older than that.
    if (!now || !editor.current || base.current !== before || now.version === before) return;
    if (edited.current && !isSame(editor.current.text(), now.text)) return setTheirs(now);
    take(now);
  });
  const leaving = useEffectEvent((event: BeforeUnloadEvent) => { if (isEdited) event.preventDefault(); });
  useEffect(() => {
    const [look, leave] = [() => void lookAgain(), (event: BeforeUnloadEvent) => leaving(event)];
    addEventListener('focus', look);
    addEventListener('beforeunload', leave);
    return () => {
      removeEventListener('focus', look);
      removeEventListener('beforeunload', leave);
    };
  }, []);

  /** One after the other: the second stands on the version that the first has made. */
  const saving = useRef(Promise.resolve());
  const save = (over?: string | null): Promise<void> => (saving.current = saving.current.then(() => write(over === undefined ? base.current : over)));
  /** `over`: the version the person has seen and writes over. The core keeps a copy of it. */
  async function write(over: string | null): Promise<void> {
    if (!editor.current) return;
    const text = editor.current.text();
    setTrouble(null);
    try {
      base.current = (await (keeper ? keeper.write(over, text) : tellDesk(z.object({ version: z.string() }), 'text', { project, path, version: over, text }))).version;
      setTheirs(null);
      setMine(null);
      // What was typed while it was on its way is not saved.
      const isStill = editor.current?.text() === text;
      setEdited(!isStill);
      setSaved(isStill);
    } catch (error) {
      await notWritten(error, text);
    }
  }
  async function notWritten(error: unknown, text: string): Promise<void> {
    const now = isCode(error, 'changed') || isCode(error, 'exists') ? await read().catch(() => null) : null;
    if (now && isSame(now.text, text)) {
      base.current = now.version;
      setEdited(false);
    } else if (now) setTheirs(now);
    else setTrouble(whyOf(error));
  }
  const restore = (): Promise<void> => (saving.current = saving.current.then(async () => {
    if (!editor.current) return;
    const own = ownWords();
    setTrouble(null);
    try {
      const next = await keeper!.write(base.current, null);
      if (editor.current) return giveWay(next, 'original', own);
      // The page was left meanwhile, perhaps with something typed since.
      setMine({ text: draftNow()?.text ?? own, to: 'theirs' });
      keepDraft(null);
    } catch (error) {
      const now = isCode(error, 'changed') ? await read().catch(() => null) : null;
      if (now && edited.current) return setTheirs(now);
      // None of these words are the person's: they see what is there now, and can press again.
      if (now) take(now);
      // It may be done all the same, and then these words stand nowhere else.
      else if (editor.current && !mineNow()) setEdited(true);
      else if (!editor.current && !draftNow() && !mineNow()) setMine({ text: own, to: 'theirs' });
      setTrouble(whyOf(error));
    }
  }));
  /** Where nothing was written since other words gave way, those are still the person's own, and not what stands here now. */
  const ownWords = (): string => (edited.current ? null : mineNow()?.text) ?? editor.current!.text();
  /** `own`: the words of the person before it was asked for. */
  function giveWay(next: State, to: Mine['to'], own = ownWords()): void {
    const last = edited.current ? editor.current!.text() : own;
    take(next);
    if (!isSame(last, next.text)) setMine({ text: last, to });
  }
  function take(next: State): void {
    editor.current?.take(next.text);
    base.current = next.version;
    const own = mineNow();
    if (own) setMine({ ...own, to: 'theirs' });
    setTheirs(null);
    setEdited(false);
    setSaved(false);
  }
  function takeMine(): void {
    // Newer words may have stood here.
    editor.current!.take(mine!.text, true);
    setMine(null);
    setEdited(true);
  }
  useKey('mod+S', () => { if (isEdited && !theirs) void save(); }, { inFields: true });

  const difference = theirs && editor.current ? differenceOf(theirs.text, editor.current.text()) : '';
  return (
    <div className="one-text">
      <div className="one-text-bar">
        {!keeper && <bdi className="leaf-path"><code>{short(path)}</code></bdi>}
        <span role="status">{isEdited ? t('desk.edit.unsaved') : isSaved ? t('desk.edit.saved') : first?.version === null ? t('desk.edit.new') : ''}</span>
        <span className="one-text-acts">
          {keeper && <Button label={t('desk.edit.restore')} off={!first || keeper.isOriginal || theirs !== null} onPress={restore} />}
          <Button kind={isEdited && !theirs ? 'main' : 'plain'} label={t('desk.edit.save')} hint="⌘S" off={!isEdited || theirs !== null} onPress={() => save()} />
        </span>
      </div>
      {failed && <Notice level="trouble" answers={<Button kind="bare" label={t('state.tryAgain')} onPress={load} />}>{t('desk.edit.notRead', { why: failed })}</Notice>}
      {trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{t('settings.notSaved', { why: trouble })}</Notice>}
      {mine && <Notice level="info" onClose={() => setMine(null)} answers={<Button kind="bare" label={t('desk.edit.backToMine')} onPress={takeMine} />}>{t(mine.to === 'original' ? 'desk.edit.restored' : 'desk.edit.tookTheirs')}</Notice>}
      {theirs && (
        <section className="both" aria-label={t('desk.edit.changed')}>
          <Notice
            level="info" name={t('desk.edit.changed')}
            answers={<><Button label={t('desk.edit.takeTheirs')} onPress={() => giveWay(theirs, 'theirs')} /><Button label={t('desk.edit.keepMine')} onPress={() => save(theirs.version)} /></>}
          >
            {t(theirs.version === null ? 'desk.edit.gone' : 'desk.edit.changedNote')}
          </Notice>
          {difference && <DiffView path={path} diff={difference} />}
        </section>
      )}
      {!first && !failed && <p>{t('settings.loading')}</p>}
      <div className="editor" ref={place} hidden={!first} />
    </div>
  );
}
