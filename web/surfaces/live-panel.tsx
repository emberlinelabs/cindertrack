import { useState } from 'react';
import { Piece } from '../frame/pieces.tsx';
import { keepQuiet } from '../frame/shown.ts';
import { useChat } from '../live/use-store.ts';
import { useShells } from '../shells/shells-here.ts';
import { t } from '../words/words.ts';
import { useGround, useText } from './ground.ts';
import type { Drawn } from './parts.tsx';
import './live-panel.css';

/** A page of the panel within a screen of an agent: the same as there, with all one can do in it. */
export function LivePanel({ its, spot }: Drawn) {
  const { chatId } = useGround();
  const path = useText(its.path ?? '', spot);
  if (chatId === null) return <p className="surface-missing">{t('frame.noChat')}</p>;
  return (
    <div className="surface-panel" data-page={its.page as string}>
      {its.page === 'terminal' ? <LiveTerminal chatId={chatId} name={path} /> : its.page === 'browser' ? <Piece is="Browser" chatId={chatId} path={undefined} /> : <Piece is={its.page === 'files' ? 'Files' : 'Changes'} chatId={chatId} path={path || undefined} />}
    </div>
  );
}

/** By its name too, so that a screen that was kept finds the terminal of today. */
function LiveTerminal({ chatId, name }: { chatId: string; name: string }) {
  const chat = useChat(chatId);
  const shells = useShells(chatId)?.filter(({ projectId }) => projectId === chat?.projectId);
  if (!shells || !chat) return null;
  const shell = shells.find(({ id }) => id === name) ?? shells.findLast((one) => one.name === name);
  if (!shell) return <p className="surface-missing">{t('surface.noTerminal', { name })}</p>;
  return <Quiet key={shell.id} chatId={chatId} path={shell.id} />;
}

/** It stands among other things, and one may be about to write a message: it takes the keys only when it is pressed. */
function Quiet({ chatId, path }: { chatId: string; path: string }) {
  useState(() => keepQuiet(path));
  return <Piece is="Terminal" chatId={chatId} path={path} />;
}
