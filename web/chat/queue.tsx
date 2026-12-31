import { ArrowDown, ArrowUp, Clock, CornerDownLeft, Ellipsis, Merge, Pencil, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';

import { payerOf } from '../../protocol/accounts.ts';
import type { Outgoing } from '../../protocol/commands.ts';
import { newId } from '../../protocol/ids.ts';
import { replyIn, reworded, wordsOf } from '../../protocol/reply.ts';
import type { Named } from '../../protocol/preset-names.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { useClock } from '../list/clock.ts';
import { clockOf } from '../list/times.ts';
import { tell } from '../list/way-back.ts';
import { act, dropWaiting, takeUnsent } from '../live/act.ts';
import { here } from '../live/here.ts';
import { useLineTo } from '../live/machines.ts';
import { useChat, useLists, useWaiting } from '../live/use-store.ts';
import { keyFact } from '../frame/keys.ts';
import { Button } from '../parts/button.tsx';
import { Menu } from '../parts/menu.tsx';
import { toldAs } from '../crew/told-as.ts';
import { facts, said, t, withMore } from '../words/words.ts';
import { useSendWith } from './asked.ts';
import { isOfInputMethod, nowKey } from './box-keys.ts';
import { WithCommand } from './command-tag.tsx';
import { putAhead, type Draft } from './draft.ts';
import { goesInto, goingNow } from './going.ts';
import { LaterMenu, useMoments, whenGoes, type Later } from './later.tsx';
import { beginRewrite, cancelRewrite, fateOf, keepHolding, saveRewrite, takeRewrite, thisPage, useRewrite, writeRewrite } from './rewrite.ts';
import { lift, staysUnder } from './lift.ts';
import './queue.css';

const minute = 60_000;

export interface QueuedProps { chatId: string; /** Those a message may name. */ presets: readonly Named[] | undefined; canSteer: boolean; canNow: boolean; takesBack: boolean; listRef(list: HTMLUListElement | null): void; onLeave(): void; onTrouble(text: string): void }
/** All that was written and is not in the talk yet. It comes with the talk: before that nobody misses it. */
export function Queued({ chatId, ...more }: QueuedProps): ReactNode {
  const chat = useChat(chatId);
  return chat && <><Refusals chatId={chatId} presets={more.presets} /><OnTheirWay chat={chat} presets={more.presets} /><Queue chat={chat} {...more} /></>;
}

/**
 * Messages the agent has not read, above the box. First those that went into its turn, which can only be hurried or taken back; then those that wait for
 * its end: changed, moved and taken back, all by keyboard too. `onLeave`: the keys go back to the box. */
function Queue({ chat, presets, canSteer, canNow, takesBack, listRef, onLeave, onTrouble }: { chat: ChatLine } & Omit<QueuedProps, 'chatId'>): ReactNode {
  const rewrite = useRewrite(chat.id);
  const isOn = useLineTo(chat.id).is === 'on';
  const [said, setSaid] = useState('');
  /** The one that shows all of its words. */
  const [whole, setWhole] = useState<string | null>(null);
  /** The order in which the lines were let go of, as long as the queue is the one they were dragged in: the core says its own a moment later. */
  const [dropped, setDropped] = useState<{ was: string; ids: string[] } | null>(null);
  const sendWith = useSendWith();
  const { queue, id: chatId } = chat;
  const { goals } = useLists();
  /** A command, a goal or a reply is joined with nothing. */
  const isAlone = ({ id, text }: Outgoing) => text.startsWith('/') || replyIn(text) !== null || goals.some((goal) => goal.id === id);
  const moments = useMoments(payerOf(chat.adapter, chat.options.account), chatId);
  const now = useClock((at) => Math.floor(at / minute)) * minute;
  const isWorking = chat.state === 'working' || chat.state === 'asking';
  const going = goingNow(chat);
  const mine = queue.find(({ id }) => id === rewrite?.id && id !== going?.id);
  // An old list says nothing: only with a line is it known what has become of the message.
  const fate = rewrite && isOn ? fateOf(rewrite, mine) : null;
  useEffect(() => {
    if (fate === 'open') keepHolding(chatId);
    else if (fate === 'saved') takeRewrite(chatId);
    else if (fate === 'left' && mine) beginRewrite(chatId, mine);
    else if (fate === 'lost') {
      const left = takeRewrite(chatId);
      if (!left || left.text === left.was) return;
      putAhead(chatId, { text: left.text, files: [] });
      onTrouble(t('box.wordsMoved'));
      // Its field had the keys, and is gone.
      if (document.activeElement === document.body) onLeave();
    }
  }, [chatId, rewrite?.id, fate]);
  if (queue.every(({ id }) => id === going?.id)) return null;

  const run = (work: Promise<void>): Promise<boolean> =>
    work.then(() => true, (error: Error) => {
      onTrouble(t('box.notDone', { reason: error.message }));
      return false;
    });
  const isGiven = ({ id }: Outgoing) => chat.given?.includes(id) ?? false;
  /** Before what the agent has already there is no place. */
  const first = queue.findIndex((message) => !isGiven(message) && message.id !== going?.id);
  const steer = (message: Outgoing, isUrgent = false) => run(act({ type: 'steer', chatId, message, ...(isUrgent && canNow && { now: true as const }) }));
  const steers = (message: Outgoing) => isWorking && canSteer && !isGiven(message) && !isElsewhere(message) && goesInto(message);
  const move = (message: Outgoing, to: number) => {
    if (isGiven(message) || to < first || to >= queue.length) return setDropped(null);
    void run(act({ type: 'queue-move', chatId, messageId: message.id, to })).then((isDone) => (isDone ? setSaid(t('box.moved', { place: to + 1 })) : setDropped(null)));
  };
  const isOpen = rewrite?.by === thisPage() && !rewrite.isSaving;
  function isElsewhere({ changing }: Outgoing): boolean {
    return changing !== undefined && changing !== thisPage();
  }
  const edit = (message: Outgoing) => {
    // The agent has these words: they can be seen whole, and written anew once they are back in the box.
    if (isGiven(message)) return setWhole((id) => (id === message.id ? null : message.id));
    // The words of the one that is open are saved or left first. One that a page of this browser has left can be taken up at once.
    if (isOpen && rewrite.id !== message.id && rewrite.text !== rewrite.was) return document.querySelector<HTMLElement>('.queue textarea')?.focus();
    if (!isElsewhere(message) || rewrite?.id === message.id) beginRewrite(chatId, message);
  };
  const setLater = (message: Outgoing, later: Later | null) => void run(act({ type: 'queue-later', chatId, messageId: message.id, later }));
  // Only once the core has let go of it: else it would stand in the box and be sent as well.
  const takeBack = (message: Outgoing) => {
    if (isGiven(message) && !takesBack) return;
    const back = asDraft(chatId, message);
    void run(act({ type: 'queue-take-back', chatId, messageId: message.id })).then((isDone) => {
      if (!isDone) return;
      putAhead(chatId, back);
      onLeave();
    });
  };
  /** What a person wrote is not thrown away without a way back. */
  const drop = (message: Outgoing) => {
    const back = asDraft(chatId, message);
    void run(act({ type: 'queue-take-back', chatId, messageId: message.id })).then((isDone) => {
      if (!isDone) return;
      tell(() => t('box.dropped'), async () => putAhead(chatId, back));
      onLeave();
    });
  };
  async function steerAll(): Promise<void> {
    for (const message of queue.filter(steers)) if (!(await steer(message))) return;
  }
  const was = queue.map(({ id }) => id).join(' ');
  const waiting = queue.filter(({ id }) => id !== going?.id);
  // The core has said another order since: this one must not come back when the queue happens to be as it was.
  if (dropped && dropped.was !== was) setDropped(null);
  // The first of them may be on its way to the agent meanwhile.
  const lines = dropped?.was === was ? dropped.ids.flatMap((id) => waiting.find((one) => one.id === id) ?? []) : waiting;
  const canMove = (message: Outgoing) => queue.length - first > 1 && !isGiven(message) && !(isOpen && rewrite.id === message.id);
  const beginMove = ({ nativeEvent, currentTarget }: PointerEvent<HTMLLIElement>, message: Outgoing) => {
    if (!canMove(message)) return;
    lift(nativeEvent, currentTarget.parentElement!, currentTarget, lines.findIndex((one) => !isGiven(one)), (to) => {
      const ids = lines.filter((one) => one !== message).map(({ id }) => id).toSpliced(to, 0, message.id);
      flushSync(() => setDropped({ was, ids }));
      // By its place and not by who stands there: the core may not have said the order of the drag before.
      move(message, queue.length - lines.length + to);
    });
  };

  function onKeyDown(event: KeyboardEvent<HTMLLIElement>, message: Outgoing, at: number): void {
    if (event.target !== event.currentTarget) return;
    const row = event.currentTarget;
    const isUp = event.key === 'ArrowUp';
    if (isUp || event.key === 'ArrowDown') {
      if (event.altKey) move(message, at + (isUp ? -1 : 1));
      else {
        const next = (isUp ? row.previousElementSibling : row.nextElementSibling) as HTMLElement | null;
        if (next) next.focus();
        else if (!isUp) onLeave();
      }
    } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      if (isGiven(message) ? canNow : steers(message)) void steer(message, true);
    } else if (event.key === 'Enter') edit(message);
    else if (event.key === 'Delete' || event.key === 'Backspace') takeBack(message);
    else if (event.key === 'Escape') onLeave();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <section className="queue" aria-label={t('box.waiting')}>
      {/* Where it goes on by itself, the line over the box says when, and what waits goes then. */}
      {chat.queueHeld && chat.goesOnAt === undefined && queue.some(({ later }) => !later) && (
        <p className="held">{t('box.held')} <Button onPress={() => void run(act({ type: 'queue-go-on', chatId }))} label={t('box.goOn')} /></p>
      )}
      <ul ref={(list) => { listRef(list); if (list) staysUnder(list); }} aria-describedby={`${chatId}-queue-keys`}>
        {lines.map((message) => ({ message, at: queue.indexOf(message) })).map(({ message, at }) => (
          <li key={message.id} tabIndex={at === queue.length - 1 ? 0 : -1} onKeyDown={(event) => onKeyDown(event, message, at)} data-whole={whole === message.id || undefined} data-moves={canMove(message) || undefined} onPointerDown={(event) => beginMove(event, message)}>
            {isOpen && rewrite.id === message.id ? (
              <Edit
                text={wordsOf(rewrite.text)} isEmptied={!wordsOf(rewrite.text).trim() && wordsOf(message.text) !== ''}
                onWrite={(text) => writeRewrite(chatId, reworded(rewrite.text, text))}
                onSplit={([first, second]) => void run(saveRewrite(chatId, { type: 'queue-split', chatId, messageId: message.id, texts: [reworded(rewrite.text, first), second], newId: newId() }))}
                onSave={() => {
                  const { text } = rewrite;
                  if (text !== message.text) void run(saveRewrite(chatId, { type: 'queue-change', chatId, messageId: message.id, text }));
                  else cancelRewrite(chatId);
                }}
                onCancel={() => cancelRewrite(chatId)}
              />
            ) : (
              <>
                <span className="what">
                  <span className="text" onClick={() => setWhole(whole === message.id ? null : message.id)}><bdi><WithCommand presets={presets} text={newsOf(message) || wordsOf((rewrite?.isSaving && rewrite.id === message.id && rewrite.text) || message.text) || facts(...message.files.map(({ name }) => name))} /></bdi></span>
                  {isWorking && !message.later && <small>{t(isGiven(message) ? 'box.readsNext' : 'box.notNow.turn')}</small>}
                </span>
                {isElsewhere(message) && <small>{t('box.beingChanged')}</small>}
                {message.from === 'app' && !newsOf(message) && <small>{t('chat.writtenByApp')}</small>}
                {message.text && message.files.length > 0 && <small>+{message.files.length}</small>}
                {message.later && (
                  <LaterMenu
                    payer={payerOf(chat.adapter, chat.options.account)} beside={chatId} isSet onPick={(later) => setLater(message, later)}
                    button={<Button kind="bare" icon={Clock} label={`${message.later.plan ? `${t('box.plan')} ` : ''}${whenGoes(message.later, now)}`} hint={t('box.later')} />}
                  />
                )}
                {isGiven(message) ? (
                  <span className="queue-tools">
                    {canNow && <Button kind="bare" label={t('box.now')} hint={nowKey(sendWith)} onPress={() => void steer(message, true)} />}
                    {takesBack && <Button kind="bare" icon={Undo2} hint={t('box.takeBack')} onPress={() => takeBack(message)} />}
                  </span>
                ) : <span className="queue-tools">
                  {steers(message) && <Button kind="bare" label={t('box.intoTurn')} onPress={() => void steer(message)} />}
                  <Menu
                    button={<Button kind="bare" icon={Ellipsis} hint={t('box.more')} />}
                    items={[
                      ...(!isElsewhere(message) || rewrite?.id === message.id ? [{ label: t('box.edit'), icon: Pencil, ...keyFact('⏎'), onPress: () => edit(message) }] : []),
                      { label: t('box.takeBack'), icon: Undo2, onPress: () => takeBack(message) },
                      ...(queue.filter(steers).length > 1 ? [{ label: t('box.steerAll'), icon: CornerDownLeft, onPress: steerAll }] : []),
                      ...(at > first && message.from === queue[at - 1]!.from && !message.changing && !queue[at - 1]!.changing && !isAlone(message) && !isAlone(queue[at - 1]!) ? [{ label: t('box.join'), icon: Merge, onPress: () => void run(act({ type: 'queue-join', chatId, messageId: message.id })) }] : []),
                      'line',
                      ...(at > first ? [{ label: t('box.up'), icon: ArrowUp, ...keyFact('⌥↑'), onPress: () => move(message, at - 1) }] : []),
                      ...(at < queue.length - 1 ? [{ label: t('box.down'), icon: ArrowDown, ...keyFact('⌥↓'), onPress: () => move(message, at + 1) }] : []),
                      ...(message.later ? [] : ['line' as const, ...moments.map(({ label, later }) => ({ label: t('box.goes', { when: label }), icon: Clock, fact: clockOf(later.at, now), onPress: () => setLater(message, later) }))]),
                      'line',
                      { label: t('file.delete'), icon: Trash2, danger: true, onPress: () => drop(message) },
                    ]}
                  />
                </span>}
              </>
            )}
          </li>
        ))}
      </ul>
      <span id={`${chatId}-queue-keys`} hidden>{t('box.queueKeys')}</span>
      <span className="sr-only" role="status">{said}</span>
    </section>
  );
}

/** What the app has to tell is meant for the agent: here stands what it is to the person. */
function newsOf(message: Outgoing): string {
  const told = toldAs(message);
  return told ? (told.theirs ? withMore(told.line, told.theirs) : told.line) : '';
}

/** `isEmptied`: nothing is left of its words. That is no way to save it, and to close as if it were would leave the old ones to be sent. */
function Edit({ text: value, isEmptied, onWrite, onSave, onSplit, onCancel }: { text: string; isEmptied: boolean; onWrite(text: string): void; onSave(): void; onSplit(texts: [string, string]): void; onCancel(): void }): ReactNode {
  const field = useRef<HTMLTextAreaElement>(null);
  const composedAt = useRef<number | null>(null);
  const [caret, setCaret] = useState(value.length);
  const halves: [string, string] = [value.slice(0, caret), value.slice(caret)];
  const canSplit = halves.every((half) => half.trim() !== '' && !half.trimStart().startsWith('/'));
  useEffect(() => {
    const row = field.current!.closest('li');
    field.current!.focus();
    field.current!.setSelectionRange(value.length, value.length);
    return () => row?.focus();
  }, []);
  return (
    <>
      <textarea
        ref={field} className="wrote" rows={1} value={value} aria-label={t('box.edit')} onChange={(event) => { onWrite(event.target.value); setCaret(event.target.selectionStart); }} onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onCompositionEnd={(event) => void (composedAt.current = event.timeStamp)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (isOfInputMethod(event.nativeEvent, composedAt.current)) return;
          if (event.key === 'Escape') onCancel();
          else if (event.key === 'Enter' && !event.shiftKey && !matchMedia('(pointer: coarse)').matches) { if (!isEmptied) onSave(); }
          else return;
          event.preventDefault();
        }}
      />
      <span className="queue-tools open">
        {canSplit && <Button kind="bare" onPress={() => onSplit(halves)} label={t('box.split')} />}
        <Button onPress={onCancel} label={t('box.cancel')} />
        <Button onPress={onSave} label={t('box.save')} off={isEmptied} />
      </span>
    </>
  );
}

/** What was to become a goal, or to go on with one, still is when it stands in the box again. To be asked before the message is let go of: with it its goal goes. */
function asDraft(chatId: string, message: Outgoing): Draft {
  const { store } = here();
  if (store.lists().goals.some(({ id }) => id === message.id)) return { ...message, goal: true };
  const unsent = store.waiting(chatId).find(({ action }) => action.message.id === message.id)?.action;
  return { ...message, ...(unsent && unsent.type !== 'steer' && { goal: unsent.goal }), ...(unsent?.type === 'send' && { again: unsent.again }) };
}

/** Back into the box: out of this browser if it never left it, else once the core has let go of it. */
export async function takeBack(chatId: string, message: Outgoing): Promise<void> {
  const back = asDraft(chatId, message);
  try {
    if (!takeUnsent(chatId, message.id)) await act({ type: 'queue-take-back', chatId, messageId: message.id });
    putAhead(chatId, back);
  } catch (error) {
    tell(() => t('box.notDone', { reason: (error as Error).message }));
  }
}

/** Messages written while the line is away. */
function OnTheirWay({ chat: { id: chatId, queue }, presets }: { chat: ChatLine } & Pick<QueuedProps, 'presets'>): ReactNode {
  const isAway = useLineTo(chatId).is !== 'on';
  const shown = useWaiting(chatId).filter((one) => one.state === 'on-its-way' && !queue.some(({ id }) => id === one.action.message.id));
  if (!isAway || shown.length === 0) return null;
  return (
    <ul className="queue kept" role="status">
      {shown.map(({ action: { message } }) => (
        <li key={message.id}>
          <span className="text"><bdi><WithCommand presets={presets} text={wordsOf(message.text) || facts(...message.files.map(({ name }) => name))} /></bdi></span>
          <small>{t('box.onceBack')}</small>
          <span className="queue-tools open"><Button kind="bare" icon={Undo2} hint={t('box.takeBack')} onPress={() => takeBack(chatId, message)} /></span>
        </li>
      ))}
    </ul>
  );
}

/** Messages the core did not take: with the reason, and never thrown away without a word. */
function Refusals({ chatId, presets }: Pick<QueuedProps, 'chatId' | 'presets'>): ReactNode {
  const refused = useWaiting(chatId).filter(({ state }) => state === 'refused');
  if (refused.length === 0) return null;
  return (
    <ul className="refusals" role="alert">
      {refused.map(({ action, error }) => (
        <li key={action.message.id}>
          <span className="text"><bdi><WithCommand presets={presets} text={wordsOf(action.message.text) || facts(...action.message.files.map(({ name }) => name))} /></bdi></span>
          <small>{t('chat.notSent')}{error && <>: <bdi>{said(error.text)}</bdi></>}</small>
          <span className="queue-tools open">
            <Button onPress={() => { putAhead(chatId, asDraft(chatId, action.message)); dropWaiting(chatId, action.message.id); }} label={t('box.takeBack')} />
            <Button onPress={() => void act(action).catch(() => {})} label={t('box.sendAgain')} />
          </span>
        </li>
      ))}
    </ul>
  );
}
