import type { Ports } from '../live/ports.ts';
import { Refusal } from '../refusal.ts';
import { insist, type Grounds } from './grounds.ts';
import { createPlaces, type Room } from './places.ts';

export type Rooms = ReturnType<typeof createRooms>;

/** `home`: our own data, which is closed to everybody. */
export function createRooms({ ports, home, grounds }: { ports: Pick<Ports, 'lists' | 'projects'>; home: string; grounds: Grounds }) {
  const places = createPlaces({
    closed: home,
    readable: () => [...grounds.temporary, ...ports.projects().map((project) => project.path).filter(grounds.has)],
  });
  return {
    places,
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
