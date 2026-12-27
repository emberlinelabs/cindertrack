import type { Fetched, Pulled, Pushed } from '../../protocol/git.ts';
import { keep } from '../frame/kept.ts';
import { go } from '../frame/place.ts';
import { tell } from '../list/way-back.ts';
import { askCore, wayTo } from '../panels/ask-core.ts';
import { t } from '../words/words.ts';
import { stopOf, troubleOf } from './stuck.ts';

/** Fetches, pulls or pushes the folder of this chat from anywhere in the app, and tells how it went. What has to be decided about is decided in the panel of the changes. */
export async function exchange(what: 'fetch' | 'pull' | 'push', of: { projectId: string; chatId: string }): Promise<void> {
  const look = () => {
    keep(`changes view ${of.chatId}`, null);
    go({ view: 'changes', chatId: of.chatId });
  };
  try {
    const answer = await askCore<Fetched | Pulled | Pushed>(wayTo(of, `git/${what}`), { method: 'POST', body: {} });
    if (answer.state === 'half') return look();
    if (answer.state === 'done') return tell(() => t(`change.${what}ed`));
    const { text, said } = troubleOf('trouble' in answer ? answer.trouble : { why: 'no-server', said: '' });
    tell(() => [text, said.split('\n')[0]].filter(Boolean).join(' '));
  } catch (error) {
    const { text, files } = stopOf(error);
    if (files) look();
    tell(() => text);
  }
}
