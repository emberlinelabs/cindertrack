import { AppWindow, ChartArea, ChevronRight, Diff, FileText, Flag, Smartphone, SquareTerminal, Workflow, type LucideIcon } from 'lucide-react';
import type { ItemOf } from '../../protocol/items.ts';
import { placeShown } from '../frame/shown.ts';
import { addressOf } from '../frame/place.ts';
import { t } from '../words/words.ts';
import { useChatPlace } from './chat-place.tsx';
import { openedBy, type Opened } from './opened.ts';
import './opened-pages.css';

const icons: Record<Opened['view'], LucideIcon> = { terminal: SquareTerminal, browser: AppWindow, files: FileText, changes: Diff, simulator: Smartphone, flow: Workflow, stats: ChartArea, goals: Flag };
/** The pages these acts opened, each once. */
export function OpenedPages({ acts }: { acts: ItemOf<'act'>[] }) {
  const { chatId, isPart } = useChatPlace();
  if (!chatId || isPart) return null;
  const pages = [...new Map(acts.flatMap((act) => openedBy(act) ?? []).map((page) => [addressOf(placeShown(chatId, page)), page])).entries()];
  if (pages.length === 0) return null;
  return (
    <p className="opened-pages">
      {pages.map(([address, { view, name }]) => {
        const Icon = icons[view];
        return <a key={address} href={address} title={t('act.open', { what: name })}><Icon aria-hidden /><bdi>{name}</bdi><ChevronRight aria-hidden className="small" /></a>;
      })}
    </p>
  );
}
