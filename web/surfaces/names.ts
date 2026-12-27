import type { SurfaceLine } from '../../protocol/surfaces.ts';
import { useLists } from '../live/use-store.ts';
import { t } from '../words/words.ts';
import { logos } from '../parts/logos/index.ts';

/** How an agent is called, by its adapter's id. */
export const agentOf = (id: string): string => logos[id]?.name ?? id.charAt(0).toUpperCase() + id.slice(1);

/** Its first words may be on their way still. */
export const titleOf = ({ title, madeBy }: SurfaceLine): string => title || t('surface.drawing', { agent: agentOf(madeBy) });

/** Where a surface's commands run: the folder its chat works in, or the project's. */
export function useFolderOf(line: SurfaceLine | undefined): string {
  const { chats, projects } = useLists();
  return chats.find(({ id }) => id === line?.chatId)?.folder ?? projects.find(({ id }) => id === line?.projectId)?.path ?? '';
}
