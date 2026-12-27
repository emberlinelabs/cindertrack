import { useState } from 'react';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';

/** A list that is read when somebody opens it. `trouble`: what to show in its place when it cannot be read; an empty list would say that there is nothing. */
export function useOpened<One>(read: () => Promise<One[]>) {
  const [list, setList] = useState<One[] | null>(null);
  const [why, setWhy] = useState<string | null>(null);
  const become = (next: One[] | null, error: string | null) => (setList(next), setWhy(error));
  const open = () => read().then((now) => become(now, null), (error: Error) => become(null, error.message));
  const close = () => become(null, null);
  return { list, open, close, trouble: why !== null && <Notice level="trouble" onClose={close}>{t('chat.couldNot', { why })} <Button kind="bare" label={t('state.tryAgain')} onPress={open} /></Notice> };
}
