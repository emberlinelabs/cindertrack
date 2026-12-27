import { MessageSquarePlus, X } from 'lucide-react';
import { z } from 'zod';
import { ProposalsSchema } from '../../protocol/letters.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { go } from '../frame/place.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import { draftOf, putAhead } from './draft.ts';
import './proposals.css';

/** Work the agent proposes. Taken up, its words stand in the box of a new chat, to be read over before they go. */
export function Proposals({ chat: { id, projectId, state, proposed } }: { chat: ChatLine }) {
  // While it works more may come, and the person has other things to look at.
  if (!proposed || state !== 'resting') return null;
  const way = `/api/chats/${encodeURIComponent(id)}/proposals`;
  const end = (its: string) => ask(z.unknown(), `${way}/end`, { method: 'POST', body: { id: its } });
  async function take(its: string): Promise<void> {
    const prompt = (await ask(ProposalsSchema, way)).proposals.find((one) => one.id === its)?.prompt;
    // Another page was quicker.
    if (prompt === undefined) return;
    // First the words, then the proposal goes. Where it did not go, the next press finds them there already.
    const box = `new:${projectId}`;
    if (!draftOf(box).text.includes(prompt)) putAhead(box, { text: prompt, files: [] });
    await end(its);
    go({ view: 'new', projectId });
  }
  return (
    <ul className="proposals" aria-label={t('box.proposals')}>
      {proposed.map(({ id: its, title }) => (
        <li key={its}>
          <Button icon={MessageSquarePlus} label={title} hint={t('box.takeProposal')} onPress={() => take(its)} />
          <Button kind="bare" icon={X} hint={t('box.dropProposal', { title })} onPress={async () => void (await end(its))} />
        </li>
      ))}
    </ul>
  );
}
