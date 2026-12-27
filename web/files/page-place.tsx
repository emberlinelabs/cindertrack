import { useMemo, useState, type ReactNode } from 'react';
import { ChatPlaceContext, type ChatPlace, type Shown } from '../chat/chat-place.tsx';
import { Viewer } from '../chat/viewer.tsx';
import { addressOf, go } from '../frame/place.ts';
import type { FilesOf } from '../live/looks.ts';
import { folderOf } from './desk.ts';

/** An address in a file begins in the folder of that file, and with "/" in the project. */
function wholeWay(folder: string, to: string): string {
  let way = to;
  try {
    way = new URL(to, `http://x/${folder ? `${folder}/` : ''}`).pathname.slice(1);
    return decodeURIComponent(way);
  } catch {
    // A "%" that is only a sign, as in `100%.md`.
    return way;
  }
}

/** Pictures are asked for from the folder of the project. */
export const picturesFrom = (path: string, text: string): string => text.replaceAll(/(!\[[^\]]*\]\()(?![a-z]+:|\/|#)([^)\s]+)/gi, (_, before: string, to: string) => before + wholeWay(folderOf(path), to));

/** Words of a file are drawn as those of a chat are; this says where their links and pictures lead. */
export function PagePlace({ of, path, children }: { of: FilesOf; path: string; children: ReactNode }) {
  const chatId = of.chatId!;
  const { projectId } = of;
  const [drawn, setDrawn] = useState<Shown | null>(null);
  const place = useMemo((): ChatPlace => {
    const folder = folderOf(path);
    return {
      chatId, projectId, folder, named: new Map(), agent: '', adapter: '',
      fileAt: (to, line) => addressOf({ view: 'files', chatId, path: `${wholeWay(folder, to)}${line ? `:${line}` : ''}` }),
      changesAt: (to) => addressOf({ view: 'changes', chatId, path: wholeWay(folder, to) }),
      openPicture: (pictures, at) => {
        const shown = new URL(pictures[at]!.src, location.origin).searchParams.get('path');
        if (shown) go({ view: 'files', chatId, path: shown });
        // It was drawn from the words, and is no file.
        else setDrawn(pictures[at]!);
      },
    };
  }, [chatId, projectId, path]);
  return (
    <ChatPlaceContext value={place}>
      {children}
      {drawn && <Viewer pictures={[drawn]} first={0} onClose={() => setDrawn(null)} />}
    </ChatPlaceContext>
  );
}
