import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { confirmsWord } from '../files/match.ts';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import './seek.css';

interface SeekProps {
  name: string;
  value: string;
  onChange: (value: string) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  /** What came of it: a count, or that there is nothing. */
  children?: ReactNode;
  /** Whether it gets the focus as it comes; not on a phone, whose keyboard would come with it. */
  focus?: boolean;
  /** The id of the line in the list below that Enter would take, for who only hears it. */
  marked?: string | undefined;
  onClose: () => void;
}

/** A field to find something in the page below it. */
export function Seek({ name, value, onChange, onKeyDown, children, focus = true, marked, onClose }: SeekProps) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focus) field.current!.select();
  }, [focus]);
  return (
    <div className="panel-seek" role="search">
      <Search />
      <input
        ref={field} type="text" inputMode="search" aria-label={name} aria-activedescendant={marked} placeholder={name} value={value} autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && confirmsWord(event.nativeEvent)) return;
          if (event.key !== 'Escape') return onKeyDown?.(event);
          event.stopPropagation();
          onClose();
        }}
      />
      {children}
      <Button icon={X} hint={t('frame.close')} onPress={onClose} />
    </div>
  );
}

/** Next and previous, for a field that goes from hit to hit. */
export const Steps = ({ at, count, onStep }: { at: number; count: number; onStep: (step: 1 | -1) => void }) => (
  <>
    <span role="status">{count > 0 ? `${at}/${count}` : t('panel.noHit')}</span>
    <Button icon={ChevronUp} hint={t('panel.previousHit')} off={count === 0} onPress={() => onStep(-1)} />
    <Button icon={ChevronDown} hint={t('panel.nextHit')} off={count === 0} onPress={() => onStep(1)} />
  </>
);
