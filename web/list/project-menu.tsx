import { Archive, ArrowDown, ArrowUp, Clock, MoreHorizontal, Pencil, Pin, PinOff, Smile } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { z } from 'zod';
import type { ProjectLine } from '../../protocol/wire.ts';
import { idThere, machineOf } from '../../protocol/machines.ts';
import { here } from '../live/here.ts';
import { ask } from '../live/ask.ts';
import { wayBeside } from '../live/machines.ts';
import { Button } from '../parts/button.tsx';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { t } from '../words/words.ts';
import { Beside } from './beside.tsx';
import { layOut } from './order.ts';
import { putAway, renameProject } from './project-acts.ts';
import { movedTo } from './projects.ts';
import { tellFailed } from './way-back.ts';

const post = (project: ProjectLine, what: string, body: object) => ask(z.unknown(), wayBeside(project.id, `/api/projects/${what}`), { method: 'POST', body }).then(() => {}, tellFailed);
/** The projects of one computer as they stand now, those of the list and in its order, and how many of them stand first by hand. */
function standing(of: ProjectLine): { ids: string[]; placed: number } {
  const { projects, chats } = here().store.lists();
  const mine = projects.filter(({ id, missing }) => !missing && machineOf(id) === machineOf(of.id));
  const families = chats.filter(({ archivedAt }) => archivedAt === null).map((chat) => ({ chat, helpers: [], heat: 'older' as const, since: chat.changedAt, goals: { asking: 0, ready: 0, working: 0 }, helpersAsking: 0, helpersWorking: 0 }));
  const ids = layOut(families, mine, { by: 'project', opened: {}, onScreen: null, now: Date.now() }).flatMap((entry) => (entry.kind === 'head' && entry.projectId ? [entry.projectId] : []));
  return { ids, placed: mine.filter(({ place }) => place !== undefined).length };
}

/** What a person can do with a project where it stands in the list: its name, a sign for it, its place, and away with it. */
export function ProjectMenu({ project }: { project: ProjectLine }) {
  const [writes, setWrites] = useState<'name' | 'sign' | null>(null);
  const [text, setText] = useState('');
  const write = (what: 'name' | 'sign') => { setText(project[what] ?? ''); setWrites(what); };
  const isPinned = project.place !== undefined;
  const move = (to: 1 | -1 | 'top' | 'free') => {
    const { ids, placed } = standing(project);
    const next = movedTo(ids, placed, project.id, to);
    return next && post(project, 'order', { ids: next.map(idThere) });
  };
  const keep = (event: FormEvent) => {
    event.preventDefault();
    const said = text.trim();
    if (writes === 'name' && !said) return;
    setWrites(null);
    void (writes === 'name' ? renameProject(project.id, said).catch(tellFailed) : post(project, encodeURIComponent(idThere(project.id)), { sign: said || null }));
  };
  const items: (MenuItem | 'line')[] = [
    { label: t('settings.people.rename'), icon: Pencil, onPress: () => write('name') },
    { label: t('row.sign'), icon: Smile, onPress: () => write('sign') }, 'line',
    isPinned ? { label: t('list.menu.unpin'), icon: PinOff, onPress: () => move('free') } : { label: t('row.toTop'), icon: Pin, onPress: () => move('top') },
    { label: t('row.up'), icon: ArrowUp, onPress: () => move(-1) },
    { label: t('row.down'), icon: ArrowDown, onPress: () => move(1) },
    ...(isPinned ? [{ label: t('row.byUse'), icon: Clock, onPress: () => post(project, 'order', { ids: [] }) }] : []), 'line',
    { label: t('row.putAway'), fact: t('row.putAwayWith'), icon: Archive, onPress: () => putAway([project]) },
  ];
  const [name, label] = writes === 'name' ? [t('settings.projects.label'), t('settings.projects.label')] : [t('row.sign'), t('row.signOf', { project: project.name })];
  return (
    <span className="over-of">
      <Menu button={<Button kind="bare" icon={MoreHorizontal} hint={t('row.projectMenu', { project: project.name })} />} items={items} />
      {writes && (
        <Beside name={name} onClose={() => setWrites(null)}>
          <form className="page" onSubmit={keep}>
            <input
              type="text" data-first="" aria-label={label} placeholder={label} value={text} maxLength={writes === 'name' ? 100 : 32} autoComplete="off" onFocus={(event) => event.target.select()}
              onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault(); }}
            />
            <Button label={t('list.save')} off={writes === 'name' && !text.trim()} onPress={() => keep({ preventDefault() {} } as FormEvent)} />
          </form>
        </Beside>
      )}
    </span>
  );
}
