import { go } from '../frame/place.ts';
import { useKept } from '../frame/kept.ts';
import { useGoal, useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import { useGoalPage } from './use-goal-page.ts';

/** The way to the changes that a landing could not get past, in a chat that works where they lie. Nothing where none does: the words over it name the files. */
export function InWay({ goalId }: { goalId: string }) {
  const projectId = useGoal(goalId)?.projectId;
  const why = useGoalPage(goalId).value?.stuck?.why;
  const folder = why?.kind === 'dirty' && (why.why === 'open' || why.why === 'untracked' || why.why === 'staged') ? why.folder : null;
  const chat = useLists().chats.find((one) => folder !== null && one.projectId === projectId && one.archivedAt === null && (one.folder === folder || one.folder.startsWith(`${folder}/`)));
  // They are of somebody else: the changes of that chat alone would not show them.
  const [, setScope] = useKept<{ is: 'chat' | 'folder' }>(`changes scope ${chat?.id}`, { is: 'chat' });
  if (!chat) return null;
  return <Button label={t('goal.inWay')} onPress={() => { setScope({ is: 'folder' }); go({ view: 'changes', chatId: chat.id }); }} />;
}
