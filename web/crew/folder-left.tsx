import type { ChatLine } from '../../protocol/wire.ts';
import { Button } from '../parts/button.tsx';
import { facts, t } from '../words/words.ts';
import type { Left } from './helpers.ts';
import { RemoveFolder } from './remove-folder.tsx';

/** "3 commits, 2 files not committed"; empty: there is nothing. Null: Git cannot say. */
function inWords({ commits, open }: Left): string | null {
  if (commits === null && open === null) return null;
  return facts(commits ?  t('crew.leftCommits', { count: commits }) : '', open?.length ? t('crew.leftFiles', { count: open.length }) : '');
}

/** What a helper that is through has left in a folder of its own, and the way to take that away. */
export function FolderLeft({ chat, left, isAsked, onAsk }: { chat: ChatLine; left: Left | null; isAsked: boolean; onAsk(isAsked: boolean): void }) {
  if (!left) return null;
  const what = inWords(left);
  return (
    <div className="folder-left">
      <span>{what === null ? t('crew.leftUnknown') : what ? t('crew.left', { what }) : t('crew.leftNothing')}</span>
      <Button kind="bare" label={t('crew.folder.remove')} onPress={() => onAsk(true)} />
      {isAsked && <RemoveFolder chat={chat} onClose={() => onAsk(false)} />}
    </div>
  );
}
