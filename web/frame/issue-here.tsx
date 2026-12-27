import { CircleCheck, CircleDot, ExternalLink, Link2, Link2Off } from 'lucide-react';
import { useEffect } from 'react';
import { z } from 'zod';
import type { IssueOfChat } from '../../protocol/wire.ts';
import { tieTo } from '../list/own.ts';
import { openPage } from '../list/pages-of.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Menu } from '../parts/menu.tsx';
import { facts, t } from '../words/words.ts';

/** At the head of a chat: the issue it works on, whether that is still open, and what can be done with the link. */
export function IssueHere({ chatId, issue: { number, title, address, open } }: { chatId: string; issue: IssueOfChat }) {
  // The core asks GitHub once in a while, for all that look.
  useEffect(() => void ask(z.unknown(), `/api/chats/${encodeURIComponent(chatId)}/issue`, { method: 'POST', body: {} }).catch(() => {}), [chatId, address]);
  const state = open === undefined ? null : t(open ? 'change.issues.open' : 'change.issues.closed');
  return (
    <Menu
      button={<Button kind="bare" icon={open === false ? CircleCheck : CircleDot} label={facts(`\u2068#${number}\u2069`, state)} hint={title} />}
      items={[
        { label: t('change.request.open'), icon: ExternalLink, onPress: () => void window.open(address, '_blank', 'noopener,noreferrer') },
        { label: t('change.issues.another'), icon: Link2, onPress: () => openPage(chatId, 'issue') },
        { label: t('change.issues.untie'), icon: Link2Off, onPress: () => tieTo(chatId, null) },
      ]}
    />
  );
}
