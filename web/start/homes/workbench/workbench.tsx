import { ChevronRight, Folder, SquareTerminal } from 'lucide-react';
import { useFolderChanges } from '../../../changes/changes-here.ts';
import '../../../chat/turn-fold.css';
import { addressOf, go } from '../../../frame/place.ts';
import { idOfNew } from '../../../live/not-yet.ts';
import { Button } from '../../../parts/button.tsx';
import { Counts } from '../../../parts/counts.tsx';
import { FileSign } from '../../../parts/file-sign.tsx';
import { Notice } from '../../../parts/notice.tsx';
import { t } from '../../../words/words.ts';
import './workbench.css';

/** As many as stand beside the box, or on a phone over it, without a page to scroll. */
const mostHere = () => (matchMedia('(width < 760px)').matches ? 3 : 8);

/** What lies on the bench of a project before one asks for anything: the work nobody has committed yet, and the tools. */
export function Bench({ projectId }: { projectId: string }) {
  const [chatId, most] = [idOfNew(projectId), mostHere()];
  const { changes, error, again } = useFolderChanges({ projectId, chatId });
  // All of it comes at once: what is there already must not move when the files arrive.
  if (!changes && !error) return null;
  const { files, total, lines } = changes?.state === 'here' ? changes : { files: [], total: 0, lines: null };
  return (
    <section className="bench" aria-label={t('frame.changes')}>
      {total > 0 ? (
        <div className="turn-files">
          <header>
            <b>{t('chat.changedFiles', { count: total })}</b>
            {lines && <Counts added={lines.added} removed={lines.removed} />}
            <a href={addressOf({ view: 'changes', chatId })}>{t('chat.changes')}</a>
          </header>
          <p>
            {files.slice(0, most).map(({ path, how, added, removed }) => {
              const at = path.lastIndexOf('/') + 1;
              return (
                <a key={path} href={addressOf({ view: 'changes', chatId, path })} data-how={how} title={path}>
                  <FileSign path={path} /><bdi>{path.slice(at)}</bdi><small><bdi>{path.slice(0, Math.max(0, at - 1))}</bdi></small>
                  {added !== null && removed !== null && <Counts added={added} removed={removed} />}<ChevronRight className="small" />
                </a>
              );
            })}
            {total > most && <a className="more" href={addressOf({ view: 'changes', chatId })}>{t('chat.moreFiles', { count: total - most })}</a>}
          </p>
        </div>
      ) : changes ? <p>{t(changes.state === 'here' ? 'change.nothing' : 'change.noRepository')}</p>
        : <Notice level="trouble" answers={<Button label={t('state.tryAgain')} onPress={() => void again()} />}>{error!.message}</Notice>}
      <nav className="home-tools" aria-label={t('frame.panel')}>
        <Button kind="bare" icon={Folder} label={t('frame.files')} onPress={() => go({ view: 'files', chatId })} />
        <Button kind="bare" icon={SquareTerminal} label={t('frame.terminal')} onPress={() => go({ view: 'terminal', chatId })} />
      </nav>
    </section>
  );
}
