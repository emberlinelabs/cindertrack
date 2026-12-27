import { CalendarClock, CircleCheck, MessageSquareText, PanelLeft, Search, Settings } from 'lucide-react';
import { useGuest } from '../live/guest.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { LowRoom } from '../settings/low-room.tsx';
import { Troubles } from '../settings/troubles.tsx';
import { NewButton } from '../start/begin-in.tsx';
import { NewerPage } from '../start/newer.tsx';
import { t } from '../words/words.ts';
import { BrandHome } from './brand.tsx';
import { useFinding } from './finding.ts';
import { keyOf, keyWords } from './keys.ts';
import { Piece } from './pieces.tsx';
import { addressOf, go } from './place.ts';
import { useWidth } from './width.ts';
import './list-area.css';

/** Where the words of a language or the numbers of the gauge leave `it` no room, what stands in the bar draws in, step by step. */
function keepWhole(bar: HTMLElement, it: HTMLElement): () => void {
  const watch = new ResizeObserver(() => {
    for (const how of ['no', 'hardly', 'a little', 'very']) {
      bar.dataset.tight = how;
      if (it.scrollWidth <= it.clientWidth) break;
    }
  });
  for (const part of [bar, ...bar.querySelectorAll('strong, .button, .usage-here, .new-here')]) watch.observe(part);
  return () => watch.disconnect();
}
/** The name of the app stays. */
const keepName = (bar: HTMLElement) => keepWhole(bar, bar.querySelector('strong')!);
const keepFoot = (foot: HTMLElement) => keepWhole(foot, foot);

/** The first area: the chats, with what leads to one or begins one. What one layout shows elsewhere or not at all stands in layouts/frame.css. */
export function ListArea({ chatId, onFold }: { chatId: string | null; onFold: () => void }) {
  const [, setFinding] = useFinding();
  const guest = useGuest();
  const isPhone = useWidth() === 'phone';
  const find = () => setFinding(true);
  return (
    <nav className="list" tabIndex={-1} aria-label={t('frame.chats')}>
      <header className="bar" ref={keepName}>
        <BrandHome><strong>CinderTrack</strong></BrandHome>
        <span className="usage-here">{isPhone && <Piece is="Usage" chatId={chatId} />}</span>
        <span className="on-desk"><Button icon={PanelLeft} hint={t('frame.hideList')} onPress={onFold} /></span>
        <span className="find-here"><Button icon={Search} hint={t('frame.find')} onPress={find} /></span>
        <span className="new-here"><NewButton label={t('frame.newShort')} hint={`${t('chat.new')} ${keyWords(keyOf('chat.new'))}`} /></span>
        <span className="settings-here"><Button icon={CircleCheck} hint={t('frame.allGoals')} onPress={() => go({ view: 'all' })} /><Button icon={Settings} hint={t('frame.settings')} onPress={() => go({ view: 'settings' })} /></span>
      </header>
      <div className="list-body"><Piece is="ChatList" /></div>
      {guest && <p className="whose">{t('frame.computerOf', { name: guest.of })}</p>}
      <Troubles />
      <LowRoom />
      <NewerPage />
      <footer className="ways" ref={keepFoot}>
        <Button icon={CalendarClock} hint={t('frame.schedules')} onPress={() => go({ view: 'schedules' })} />
        <span className="usage-here">{!isPhone && <Piece is="Usage" chatId={chatId} />}</span>
        <Button icon={Settings} hint={t('frame.settings')} onPress={() => go({ view: 'settings' })} />
      </footer>
      <footer className="thumb">
        <button type="button" className="find-field" onClick={find}><Search /><span>{t('list.find')}</span></button>
        <Button icon={CalendarClock} hint={t('frame.schedules')} onPress={() => go({ view: 'schedules' })} />
        <NewButton label={t('chat.new')} />
      </footer>
    </nav>
  );
}

/** On a phone in `beside`: the four places without a chat, always at the foot of them. */
export function PlacesBar({ at }: { at: 'list' | 'all' | 'schedules' | 'settings' }) {
  const { goals } = useLists();
  const waiting = goals.filter(({ state }) => state === 'needs-you' || state === 'ready').length;
  const places = [
    { view: 'list', name: t('frame.chat'), icon: MessageSquareText, count: 0 },
    { view: 'all', name: t('goal.one'), icon: CircleCheck, count: waiting },
    { view: 'schedules', name: t('frame.schedules'), icon: CalendarClock, count: 0 },
    { view: 'settings', name: t('frame.settings'), icon: Settings, count: 0 },
  ] as const;
  return (
    <nav className="places" aria-label={t('frame.places')}>
      {places.map(({ view, name, icon: Icon, count }) => (
        <a key={view} href={addressOf({ view })} aria-current={view === at ? 'page' : undefined}><Icon />{name}{count > 0 && <span>{count}</span>}</a>
      ))}
    </nav>
  );
}
