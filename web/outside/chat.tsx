import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Item } from '../../protocol/items.ts';
import { newId } from '../../protocol/ids.ts';
import { OutsideSchema, type OutsideLine } from '../../protocol/outside.ts';
import { AgentsSchema, ProjectAddedSchema } from '../../protocol/services.ts';
import { PageSchema, type Page } from '../../protocol/wire.ts';
import { OnlyRead } from '../chat/transcript.tsx';
import { go } from '../frame/place.ts';
import { Talk } from '../frame/shell.tsx';
import { useAnswer } from '../live/answers.ts';
import { act } from '../live/act.ts';
import { ask } from '../live/ask.ts';
import { Refused } from '../live/connection.ts';
import type { ChatView } from '../live/store.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { ProjectMark } from '../parts/project-mark.tsx';
import { Tip } from '../parts/tip.tsx';
import { t } from '../words/words.ts';
import { nameOf, projectOf } from './group.ts';
import { outsideWay } from './in-list.tsx';
import './chat.css';

/** The rows of its file, page by page from the end. What is written over there meanwhile is read when the core says that something is new. */
function useOutsideRows(adapter: string, id: string, changedAt: number | undefined): ChatView & { loadOlder(): void; error: Error | null } {
  const [view, setView] = useState<ChatView>({ rows: [], isLoaded: false, isComplete: false, older: 'idle' });
  const [error, setError] = useState<Error | null>(null);
  const read = useCallback((before?: number): Promise<Page> => ask(PageSchema, `${outsideWay}/${encodeURIComponent(adapter)}/${encodeURIComponent(id)}/items${before === undefined ? '' : `?before=${before}`}`), [adapter, id]);
  const now = useRef(view);
  now.current = view;

  useEffect(() => {
    let isMeant = true;
    read().then(
      ({ items, more }) => {
        if (!isMeant) return;
        const { rows, isLoaded, isComplete } = now.current;
        const first = items[0]?.firstSeq ?? 0;
        // A row has the same place each time the file is read. Where the new page does not reach what is known, only it counts.
        const joins = isLoaded && rows.some(({ firstSeq }) => firstSeq >= first);
        setView({ rows: joins ? [...rows.filter(({ firstSeq }) => firstSeq < first), ...items] : items, isLoaded: true, isComplete: joins ? isComplete : !more, older: 'idle' });
        setError(null);
      },
      (failed: Error) => isMeant && setError(failed),
    );
    return () => void (isMeant = false);
  }, [read, changedAt]);

  const loadOlder = useCallback(() => {
    const first: Item | undefined = now.current.rows[0];
    if (!first || now.current.older === 'loading') return;
    setView((before) => ({ ...before, older: 'loading' }));
    read(first.firstSeq).then(
      ({ items, more }) => setView((before) => ({ ...before, rows: [...items, ...before.rows.filter(({ firstSeq }) => firstSeq >= first.firstSeq)], isComplete: !more, older: 'idle' })),
      () => setView((before) => ({ ...before, older: 'failed' })),
    );
  }, [read]);
  return { ...view, loadOlder, error };
}

/** A chat that was begun in the agent's own program: it is read as it is, and one press takes it over. */
export function OutsideChat({ adapter, id }: { adapter: string; id: string }) {
  const { value } = useAnswer(OutsideSchema, outsideWay);
  const { projects } = useLists();
  const line = value?.chats.find((one) => one.adapter === adapter && one.id === id);
  const { error, ...view } = useOutsideRows(adapter, id, line?.changedAt);
  const project = line && projectOf(line.folder, projects);
  const chat = useMemo(() => ({ adapter, folder: line?.folder ?? '', projectId: project?.id ?? '' }), [adapter, line?.folder, project?.id]);
  const unread = view.isLoaded ? null : error;
  if ((value && !line) || (unread instanceof Refused && ['gone', 'not-found'].includes(unread.code))) {
    return <Talk head={<h1>{t('outside.gone')}</h1>}><p className="hollow">{t('outside.goneWhy')}</p></Talk>;
  }
  const title = line?.title ?? t('outside.noName');
  const head = (
    <div className="chat-name">
      <Tip text={title}><h1><bdi>{line ? title : ''}</bdi></h1></Tip>
      {line && <p><ProjectMark of={project} /><bdi>{project?.name ?? nameOf(line.folder)}</bdi><span>{t('outside.from')}</span></p>}
    </div>
  );
  return (
    <Talk head={head} foot={line && <TakeOver line={line} projectId={project?.id} />}>
      {/* That it is open over there is said at the foot, beside the way on. */}
      {!unread ? <OnlyRead name={`outside ${adapter} ${id}`} chat={chat} view={view} />
        : unread instanceof Refused && unread.code === 'open-elsewhere' ? line?.open !== 'open' && <p className="hollow">{t('outside.isOpen')}</p>
        : <p className="hollow">{t('outside.notRead', { why: unread.message })}</p>}
    </Talk>
  );
}

function TakeOver({ line, projectId }: { line: OutsideLine; projectId: string | undefined }) {
  const { adapter, id, folder, open, missing } = line;
  const { value: agents } = useAnswer(AgentsSchema, `/api/agents${projectId ? `?project=${encodeURIComponent(projectId)}` : ''}`);
  const [refused, setRefused] = useState<{ code: string; text: string } | null>(null);
  const [isTaking, setTaking] = useState(false);
  // What the core said last is newer than the list.
  const isOpen = open === 'open' || refused?.code === 'open-elsewhere';
  const isMaybe = !isOpen && (open === 'maybe' || refused?.code === 'maybe-open');
  const start = agents?.agents.find((agent) => agent.id === adapter)?.start;

  async function take(): Promise<void> {
    setRefused(null);
    setTaking(true);
    try {
      // The agents look for a chat in the folder it was begun in, so that is the project if there is none yet.
      const its = projectId ?? (await ask(ProjectAddedSchema, '/api/projects', { method: 'POST', body: { kind: 'folder', path: folder } })).project!.id;
      const chatId = newId();
      await act({ type: 'take-over', adapter, id, chatId, projectId: its, options: start ?? { model: null, effort: null, permission: 'ask', fast: false }, ...(isMaybe && { anyway: true }) });
      go({ view: 'chat', chatId }, { replace: true });
    } catch (error) {
      setRefused({ code: error instanceof Refused ? error.code : '', text: (error as Error).message });
      setTaking(false);
    }
  }
  const isKnown = refused?.code === 'open-elsewhere' || refused?.code === 'maybe-open';
  return (
    <div className="take-over"><div>
      {refused && !isKnown && <Notice level="trouble" onClose={() => setRefused(null)}>{t('outside.failedOver', { why: refused.text })}</Notice>}
      <p>{missing ? t('outside.isMissing', { folder }) : isOpen ? t('outside.isOpen') : isMaybe ? t('outside.isMaybe') : t('outside.goOnWhy')}</p>
      {/* While it is open over there one tries again once it is closed: the core looks anew each time. */}
      {!missing && <Button kind={isOpen ? 'plain' : 'main'} label={t(isMaybe ? 'outside.anyway' : 'outside.goOn')} busy={isTaking && t('outside.takingOver')} off={!agents} onPress={take} />}
    </div></div>
  );
}
