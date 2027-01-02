import { RefreshCw } from 'lucide-react';
import type { Overlap } from '../../protocol/git.ts';
import { go } from '../frame/place.ts';
import { Badge } from '../parts/badge.tsx';
import { Button } from '../parts/button.tsx';
import { FileSign } from '../parts/file-sign.tsx';
import { Mark } from '../parts/mark.tsx';
import { Notice } from '../parts/notice.tsx';
import { Pane } from '../parts/pane.tsx';
import { facts, number, t } from '../words/words.ts';
import { useAnswer } from './answer.ts';
import type { MoreProps } from './more.tsx';
import { stopOf } from './stuck.ts';
import { nameOf, type One } from './tree-acts.tsx';
import './overlap-card.css';

export interface OverlapCardProps extends Pick<MoreProps, 'of' | 'wayOf'> { trees: One[] }

/** Where several worktrees change the same file, and which of those versions Git could not bring together. Each leads to the changes of who works there. */
export function OverlapCard({ of, wayOf, trees }: OverlapCardProps) {
  const { answer, error, again } = useAnswer<Overlap>(of, wayOf('worktrees/overlap'), { watched: false });
  if (error) return <Notice level="trouble" answers={<Button label={t('state.tryAgain')} onPress={again} />}>{facts(t('overlap.name'), stopOf(error).text)}</Notice>;
  // With one alone nobody is in anybody's way, but the base may have moved on under it.
  if (!answer || (answer.trees.length < 2 && answer.files.length === 0)) return null;
  const { files, into, more } = answer;
  const clashes = files.filter(({ clash }) => clash).length;
  const who = answer.trees.map((tree) => {
    const its = trees.find(({ folder }) => folder === tree.folder);
    const chat = its?.chats.find(({ isAway }) => !isAway);
    return { name: its?.goals[0] ?? chat?.title ?? (its?.main ? t('change.treeMain') : (tree.branch ?? nameOf(tree.folder))), chatId: chat?.id };
  });
  return (
    <div className="overlap-card">
      <Pane
        name={t('overlap.name')} note={files.length > 0 && number(files.length + more)}
        end={<>{clashes > 0 && <Badge state="failed">{t('overlap.clashes', { count: clashes })}</Badge>}<Button kind="bare" icon={RefreshCw} hint={t('overlap.again')} onPress={again} /></>}
        foot={clashes > 0 && <p>{t('overlap.advice')}</p>}
      >
        {files.length === 0 ? <p className="none"><Mark state="passed" /> {t('overlap.none', { count: answer.trees.length })}</p> : (
          <ul>
            {files.map(({ path, in: its, clash, base }) => (
              <li key={path} data-clash={clash || undefined}>
                <p><FileSign path={path} /><bdi title={path}>{path}</bdi><small>{clash && <Mark state="failed" />}{facts(clash ? t('overlap.sameLines') : t('overlap.apart'), base.length > 0 && t('overlap.withBase', { base: into! }))}</small></p>
                <span>
                  {its.map((at) => {
                    const { name, chatId } = who[at]!;
                    return chatId ? <Button key={at} label={name} hint={t('overlap.see')} onPress={() => go({ view: 'changes', chatId, path })} /> : <span key={at} className="bare"><bdi>{name}</bdi></span>;
                  })}
                </span>
              </li>
            ))}
            {more > 0 && <li className="more">{t('flow.more', { count: more })}</li>}
          </ul>
        )}
      </Pane>
    </div>
  );
}
