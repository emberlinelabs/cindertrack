import { Archive, ArchiveRestore, Ellipsis, Eye, EyeOff, FolderOutput, Moon, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { payerOf } from '../../protocol/accounts.ts';
import { machineOf } from '../../protocol/machines.ts';
import { useMoments } from '../chat/later.tsx';
import { isLoose } from '../live/loose.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { HoldButton } from '../parts/hold-button.tsx';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { t } from '../words/words.ts';
import { unmarkAll, useMarked } from './marked.ts';
import { archive, lostWith, unsee, withAll } from './own.ts';
import { clockOf } from './times.ts';
import { act } from '../live/act.ts';
import { dropOf, tell } from './way-back.ts';

/** Stands over the list in place of the search while chats are marked: what can be done with all of them. */
export function MarkedBar({ isAway }: { isAway: boolean }) {
  const marked = useMarked();
  const { chats, projects } = useLists();
  const [isAsking, setAsking] = useState(false);
  // While somebody points at the list it stands still, with lines that are elsewhere by now.
  const all = chats.filter(({ id, archivedAt }) => marked.has(id) && (archivedAt !== null) === isAway);
  const ids = all.map(({ id }) => id);
  const moments = useMoments(all[0] ? payerOf(all[0].adapter, all[0].options.account) : '', ids[0] ?? '');
  useEffect(() => {
    const hear = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog:modal, [popover]:popover-open')) return;
      event.preventDefault();
      unmarkAll();
    };
    // Before "back" hears of it.
    document.addEventListener('keydown', hear, true);
    return () => document.removeEventListener('keydown', hear, true);
  }, []);
  const done = (work: () => Promise<unknown>) => async () => {
    // Marked no more at once: what is done now is told by a note.
    unmarkAll();
    await work();
  };
  const putAway = done(async () => { for (const id of ids) await archive(id); });
  const restore = done(async () => {
    const back = await withAll(ids, (chatId) => ({ type: 'archive', chatId, archived: false }));
    if (back.length > 0) tell(() => t('marked.did.restore', { count: back.length }), () => withAll(back, (chatId) => ({ type: 'archive', chatId, archived: true })).then(() => {}));
  });
  const sleep = (until: number) => done(async () => {
    const before = new Map(all.map(({ id, sleepsUntil }) => [id, sleepsUntil]));
    const asleep = await withAll(ids, (chatId) => ({ type: 'sleep', chatId, until }));
    if (asleep.length > 0) tell(() => t('marked.did.sleep', { count: asleep.length, time: clockOf(until, Date.now()) }), () => withAll(asleep, (chatId) => ({ type: 'sleep', chatId, until: before.get(chatId)! })).then(() => {}));
  });
  const move = (projectId: string, name: string) => done(async () => {
    const moved = await withAll(ids.filter((id) => all.find((chat) => chat.id === id)!.projectId !== projectId), (chatId) => ({ type: 'move', chatId, projectId }));
    if (moved.length > 0) tell(() => t('marked.did.move', { count: moved.length, project: name }));
  });
  const remove = async () => {
    setAsking(false);
    unmarkAll();
    const away = all.filter(({ archivedAt }) => archivedAt !== null).map(({ id }) => id);
    const others = await withAll(ids.filter((id) => !away.includes(id)), (chatId) => ({ type: 'archive', chatId, archived: true }));
    const gone = await withAll([...away, ...others], (chatId) => ({ type: 'delete', chatId }));
    dropOf(gone);
    // Refused, it stands where it stood.
    for (const chatId of others) if (!gone.includes(chatId)) void act({ type: 'archive', chatId, archived: false }).catch(() => {});
  };
  const along = lostWith(ids);
  const machine = machineOf(ids[0] ?? '');
  const isOnOne = all.every(({ id }) => machineOf(id) === machine);
  const targets = isOnOne ? projects.filter(({ id, missing }) => !missing && machineOf(id) === machine) : [];
  const items: (MenuItem | 'line')[] = [
    ...(isAway ? [] : [
      { label: t('list.sleep.set'), icon: Moon, items: moments.map(({ label, later: { at } }) => ({ label, fact: clockOf(at, Date.now()), onPress: sleep(at) })) },
      ...(targets.length > 0 ? [{ label: t('move.head'), icon: FolderOutput, items: targets.map(({ id, name }) => ({ label: name, onPress: move(id, name) })) }] : []),
      ...(all.some(({ unread }) => unread) ? [{ label: t('list.menu.seen'), icon: Eye, onPress: done(() => withAll(all.filter(({ unread }) => unread).map(({ id }) => id), (chatId) => ({ type: 'seen', chatId }))) }] : []),
      ...(all.some(({ unread }) => !unread) ? [{ label: t('marked.unseen'), icon: EyeOff, onPress: done(() => Promise.all(all.filter(({ unread }) => !unread).map(({ id }) => unsee(id)))) }] : []),
      'line' as const,
    ]),
    { label: t('list.menu.delete'), icon: Trash2, danger: true, onPress: () => setAsking(true) },
  ];
  return (
    <div className="list-marked" role="toolbar" aria-label={t('marked.count', { count: ids.length })}>
      <span role="status">{t('marked.count', { count: ids.length })}</span>
      <Button kind="bare" icon={isAway ? ArchiveRestore : Archive} hint={t(isAway ? 'list.menu.restore' : 'list.menu.archive')} onPress={isAway ? restore : putAway} />
      <Menu button={<Button kind="bare" icon={Ellipsis} hint={t('marked.more')} />} items={items} />
      <Button kind="bare" icon={X} hint={t('marked.end')} onPress={unmarkAll} />
      <Dialog
        name={t('marked.deleteAsk', { count: ids.length })} open={isAsking} onClose={() => setAsking(false)}
        answers={<><Button label={t('list.keep')} onPress={() => setAsking(false)} /><HoldButton label={t('list.deleteDo')} hold={t('list.deleteHold')} onDone={remove} /></>}
      >
        <p>{t('list.deleteTells')}</p>
        {all.some(({ projectId }) => isLoose(projectId)) && <p>{t('loose.deleteTells')}</p>}
        {along && <p>{t('list.deleteAlong', { what: along })}</p>}
      </Dialog>
    </div>
  );
}
