import { createContext, use } from 'react';

/** What the words of a chat need to know of it. */
export interface ChatPlace {
  /** Empty: it is only read, and nothing can be done with it here. */
  chatId: string;
  /** A part of that chat stands here, such as a sub agent: its files and pictures open, and it is not gone back to, branched or written anew. */
  isPart?: boolean;
  projectId: string;
  /** The folder its paths are said from. */
  folder: string | undefined;
  /** The files it has touched, by their bare names. */
  named: ReadonlyMap<string, string>;
  /** How its agent is called, and its id for its mark. */
  agent: string;
  adapter: string;
  /** The address of a file in the panel, for a link: a plain press goes there, with ⌘ it opens beside. None where there is no panel. */
  fileAt(path: string, line?: number): string | undefined;
  /** The same for what changed in a file. */
  changesAt(path: string): string | undefined;
  openPicture(pictures: Shown[], at: number): void;
}
/** A picture, by the address the page gets it from. */
export interface Shown {
  src: string;
  name: string;
  /** What it shows, where somebody has said so. */
  caption?: string | undefined;
}

const nowhere: ChatPlace = { chatId: '', projectId: '', folder: undefined, named: new Map(), agent: '', adapter: '', fileAt: () => undefined, changesAt: () => undefined, openPicture() {} };
export const ChatPlaceContext = createContext<ChatPlace>(nowhere);
export const useChatPlace = (): ChatPlace => use(ChatPlaceContext);
