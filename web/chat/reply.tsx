import { Reply as Sign, X } from 'lucide-react';

import { replyTo, type Reply } from '../../protocol/reply.ts';
import { Button } from '../parts/button.tsx';
import { Tip } from '../parts/tip.tsx';
import { t } from '../words/words.ts';
import { boxHere } from './box-here.ts';
import { useChatPlace } from './chat-place.tsx';
import { writeDraft, type Draft } from './draft.ts';
import { showRow } from './quote.tsx';
import './reply.css';

/** How it begins, without the marks of Markdown. */
const lineOf = ({ begins, ends }: Reply): string => `${begins.replace(/\*\*|`|^#+ |^> /g, '')}${ends === undefined ? '' : '…'}`;

/** The next message of this chat answers this one. `text` is all of it, whose first row is `itemId`. */
export function reply(chatId: string, itemId: string, who: Reply['who'], text: string): void {
  writeDraft(chatId, (now) => ({ ...now, reply: replyTo(itemId, who, text) }));
  // At once: a phone shows its keyboard only in the press itself. And once more: a menu gives the focus back to its button.
  boxHere()?.focus();
  requestAnimationFrame(() => boxHere()?.focus());
}

/** Over the words that answer an earlier message: which one, and the way back. */
export function AsReply({ name, draft, onBack }: { /** Of the draft. */ name: string; draft: Draft & { reply: Reply }; /** The caret goes back into the box. */ onBack(): void }) {
  const what = t('box.replyTo', { words: lineOf(draft.reply) });
  const leave = () => {
    writeDraft(name, (one) => ({ ...one, reply: undefined }));
    onBack();
  };
  return (
    <div className="blocked as-reply">
      <Tip text={t('box.remove', { name: what })}>
        <button type="button" className="button" data-kind="plain" aria-label={t('box.remove', { name: what })} onClick={leave}><Sign /><span><bdi>{what}</bdi></span><X className="small" /></button>
      </Tip>
      {draft.text.startsWith('/') && <p role="status">{t('box.replyNoCommand')}</p>}
    </div>
  );
}

/** On a message that was sent: what it answers, and the way there. */
export function Answers({ to }: { to: Reply }) {
  const { chatId } = useChatPlace();
  return <span className="answers-to"><Button kind="bare" icon={Sign} label={lineOf(to)} hint={t('chat.replyBack')} onPress={() => showRow(chatId, to.itemId)} /></span>;
}
