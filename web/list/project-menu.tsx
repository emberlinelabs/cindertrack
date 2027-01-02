import { Archive, ArrowDown, ArrowUp, Clock, MoreHorizontal, Pencil, Pin, PinOff, Smile } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { z } from 'zod';
import type { ProjectLine } from '../../protocol/wire.ts';
import { idThere } from '../../protocol/machines.ts';
import { ask } from '../live/ask.ts';
import { wayBeside } from '../live/machines.ts';
import { Button } from '../parts/button.tsx';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { t } from '../words/words.ts';
import { Beside } from './beside.tsx';
import { moveProject, orderProjects, putAway, renameProject } from './project-acts.ts';
import { tellFailed } from './way-back.ts';

/** What a person can do with a project where it stands in the list: its name, a sign for it, its place, and away with it. */
export function ProjectMenu({ project }: { project: ProjectLine }) {
  const [writes, setWrites] = useState<'name' | 'sign' | null>(null);
  const [text, setText] = useState('');
  const write = (what: 'name' | 'sign') => { setText(project[what] ?? ''); setWrites(what); };
  const isPinned = project.place !== undefined;
  const move = (to: 1 | -1 | 'top' | 'free') => void moveProject(project, to).catch(tellFailed);
  const keep = (event: FormEvent) => {
    event.preventDefault();
    const said = text.trim();
    if (writes === 'name' && !said) return;
    setWrites(null);
    void (writes === 'name' ? renameProject(project.id, said) : ask(z.unknown(), wayBeside(project.id, `/api/projects/${encodeURIComponent(idThere(project.id))}`), { method: 'POST', body: { sign: said || null } })).catch(tellFailed);
  };
  const items: (MenuItem | 'line')[] = [
    { label: t('settings.people.rename'), icon: Pencil, onPress: () => write('name') },
    { label: t('row.sign'), icon: Smile, onPress: () => write('sign') }, 'line',
    isPinned ? { label: t('list.menu.unpin'), icon: PinOff, onPress: () => move('free') } : { label: t('row.toTop'), icon: Pin, onPress: () => move('top') },
    { label: t('row.up'), icon: ArrowUp, onPress: () => move(-1) },
    { label: t('row.down'), icon: ArrowDown, onPress: () => move(1) },
    ...(isPinned ? [{ label: t('row.byUse'), icon: Clock, onPress: () => void orderProjects(project, []).catch(tellFailed) }] : []), 'line',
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
