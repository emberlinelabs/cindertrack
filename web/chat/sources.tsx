import { Globe } from 'lucide-react';
import type { Item } from '../../protocol/items.ts';
import { Menu } from '../parts/menu.tsx';
import { t } from '../words/words.ts';
import { leadsTo } from './links.ts';
import './sources.css';

/** The pages of the web that were read in a turn, each once, the first one first. */
export function sourcesIn(items: Item[]): { href: string; host: string }[] {
  const all = items.flatMap((item) => (item.kind === 'act' && item.body.act.kind === 'fetch' && item.body.state === 'ok' ? [leadsTo(item.body.act.address)] : []));
  return [...new Map(all.flatMap((one) => (one?.href.startsWith('http') ? [[one.href, one]] : []))).values()];
}

/** What an answer rests on: the first letters of the places, one over the other, and behind them the addresses. No picture is fetched for it: that would tell those places who looks. */
export function Sources({ items }: { items: Item[] }) {
  const all = sourcesIn(items);
  if (all.length === 0) return null;
  const hosts = [...new Set(all.map(({ host }) => host))];
  return (
    <Menu
      button={(
        <button type="button" className="button sources" data-kind="bare">
          <span className="stack" aria-hidden="true">{hosts.slice(0, 3).map((host) => <i key={host}>{host.charAt(0).toUpperCase()}</i>)}</span>
          <span>{t('chat.sources', { count: all.length })}</span>
        </button>
      )}
      items={all.map(({ href, host }) => ({ label: host, icon: Globe, about: href, onPress: () => void window.open(href, '_blank', 'noopener,noreferrer') }))}
    />
  );
}
