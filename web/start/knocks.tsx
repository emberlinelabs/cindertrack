import { Monitor, Smartphone } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { HouseSchema, KnocksSchema, type Knocks as Told } from '../../protocol/services.ts';
import { useClock } from '../list/clock.ts';
import { failed, tellFailed } from '../list/way-back.ts';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { byOurClock } from '../live/key.ts';
import { isPhone } from './code.ts';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';
import './knocks.css';

const where = '/api/knocks';
/** It comes up by itself, or moves up when another one is gone, perhaps under a finger that is on its way to something else: such a press answers nothing. */
const heedsAfter = 700;

function Knock({ knock: { id, name, words }, mayPress, onMoved, again }: { knock: Told['open'][number]; mayPress: () => boolean; /** Asks the core which questions there are. */ again: () => void; /** It has grown, and what is under it stands elsewhere. */ onMoved: () => void }) {
  const [trouble, setTrouble] = useState<string | null>(null);
  useLayoutEffect(() => { if (trouble) onMoved(); }, [trouble, onMoved]);
  const answer = (isLetIn: boolean) => {
    if (!mayPress()) return;
    return ask(KnocksSchema, `${where}/${encodeURIComponent(id)}`, { method: 'POST', body: { isLetIn } }).then((now) => putAnswer(where, now), (error) => {
      if (error.code !== 'over') return setTrouble(failed(error));
      // Somebody else was first, or it came too late: it is no question any more, and the note says why.
      tellFailed(error);
      again();
    });
  };
  return (
    // Neither of the two is the one that is due: whoever has not read the words is not to be drawn to a yes.
    <Notice level="info" icon={isPhone(name) ? Smartphone : Monitor} name={t('frame.knock.who', { device: name })} answers={<><Button label={t('frame.knock.no')} onPress={() => answer(false)} /><Button label={t('frame.knock.yes')} onPress={() => answer(true)} /></>}>
      <strong className="two-words"><bdi lang="en" dir="ltr">{words}</bdi></strong>
      {t('frame.knock.onlyIf')}
      {trouble && <span role="alert">{trouble}</span>}
    </Notice>
  );
}

/** Where it has to stand: a modal window makes all outside it dead to a press, also what lies over it. Looked after only while there is a question. */
function useTopmost(isAsked: boolean): Element {
  const [top, setTop] = useState<Element>(document.body);
  useEffect(() => {
    if (!isAsked) return;
    let open: Element[] = [];
    const look = () => {
      const now = [...document.querySelectorAll('dialog:modal')];
      // By the order in which they were opened: the page does not say it.
      open = [...open.filter((one) => now.includes(one)), ...now.filter((one) => !open.includes(one))];
      setTop(open.at(-1) ?? document.body);
    };
    look();
    const watch = new MutationObserver(look);
    watch.observe(document.body, { subtree: true, childList: true, attributeFilter: ['open'] });
    return () => {
      watch.disconnect();
      setTop(document.body);
    };
  }, [isAsked]);
  // A window that is taken away takes along what stands in it.
  return top.isConnected ? top : document.body;
}

/** Devices that came over the address open to the internet and wait for a yes: asked wherever somebody is in the app, over whatever is open. */
export function Knocks() {
  const { value: house } = useAnswer(HouseSchema, '/api/house');
  const { value, again } = useAnswer(KnocksSchema, house && !house.guest ? where : null);
  // The ones that are over leave by themselves.
  const its = useClock((now) => (value?.open ?? []).filter(({ until }) => byOurClock(until) > now).map(({ id }) => id).join(' '));
  const open = value?.open.filter(({ id }) => its.split(' ').includes(id)) ?? [];
  const top = useTopmost(its !== '');
  const box = useRef<HTMLDivElement>(null);
  const movedAt = useRef(0);
  const onMoved = useCallback(() => { movedAt.current = performance.now(); }, []);
  useLayoutEffect(() => {
    onMoved();
    box.current?.showPopover();
  }, [its, top, onMoved]);
  if (open.length === 0) return null;
  const mayPress = () => performance.now() - movedAt.current > heedsAfter;
  return createPortal(<div className="knocks" ref={box} popover="manual">{open.map((knock) => <Knock key={knock.id} knock={knock} mayPress={mayPress} onMoved={onMoved} again={again} />)}</div>, top);
}
