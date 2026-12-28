import path from 'node:path';

import type { Ports } from '../live/ports.ts';
import { Refusal } from '../refusal.ts';
import { insist, type Grounds } from './grounds.ts';
import { createPlaces, type Room } from './places.ts';

export type Rooms = ReturnType<typeof createRooms>;

/** `home`: our own data, closed but for the folders of chats. */
export function createRooms({ ports, home, grounds }: { ports: Pick<Ports, 'lists' | 'projects' | 'cutFrom'>; home: string; grounds: Grounds }) {
  const ways = {
    closed: home,
    readable: () => [...grounds.temporary, ...ports.projects().map((project) => project.path).filter(grounds.has)],
  };
  const places = createPlaces(ways);
  return {
    places,
    /**
     * For whoever only reads: also the folders in our data of all chats of this project. Of all, since a chat shows what its subagents made, and a
     * branch goes on with the words of the chat it came from. A worktree is known by the chat it was made for, the others are called after theirs.
     */
    placesOf: (projectId: string) => createPlaces({
      ...ways,
      isOpen(chatFolder) {
        const chatId = ports.cutFrom(chatFolder)?.chatId ?? path.basename(chatFolder);
        return ports.lists({ projects: [], chats: [chatId], goals: [], surfaces: [] }).chats.some((chat) => chat.projectId === projectId);
      },
    }),
    /** The project's folder, or with a chat the one this chat works in, which may be a goal's own. */
    async of(projectId: string, chatId: string | null): Promise<Room> {
      const { projects, chats } = ports.lists({ projects: [projectId], chats: chatId === null ? [] : [chatId], goals: [], surfaces: [] });
      const chat = chats.find((one) => one.projectId === projectId);
      if (!projects[0] || (chatId !== null && !chat)) throw new Refusal(404, 'not-found', 'There is no such project or chat.');
      const folder = chat?.folder ?? projects[0].path;
      insist(grounds, folder);
      return places.room(folder);
    },
  };
}
