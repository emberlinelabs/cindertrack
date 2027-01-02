import { ArrowLeft, ChevronDown, type LucideIcon } from 'lucide-react';
import type { ReactNode, Ref } from 'react';
import { Button } from '../parts/button.tsx';
import { EmptyState } from '../parts/empty-state.tsx';
import './head.css';

/** The first line of a page of the panel: what is open, a few words about it, and what one can do. */
export const Head = ({ children }: { children: ReactNode }) => <div className="panel-head">{children}</div>;

/** What is open, as the button of the menu that opens something else. */
export const Open = ({ name, hint, ref }: { name: string; hint: string; ref?: Ref<HTMLButtonElement> }) => (
  <button ref={ref} type="button" className="panel-open" title={hint} aria-label={`${name}, ${hint}`}>
    <bdi>{name}</bdi>
    <ChevronDown className="small" />
  </button>
);

/** The way back to the page before, and the name of this one. */
export const Back = ({ name, hint, onBack }: { name: string; hint: string; onBack: () => void }) => (
  <>
    <Button kind="bare" icon={ArrowLeft} hint={hint} onPress={onBack} />
    <h2 className="panel-name" title={name}><bdi>{name}</bdi></h2>
  </>
);

/** Where it lies, or how it stands. Takes the room that is left. */
export const About = ({ children }: { children?: ReactNode }) => <span className="panel-about">{children}</span>;

/** In the middle of a page with nothing on it: what will stand here, and the first act. */
export const Nothing = (its: { icon?: LucideIcon; name: string; children?: ReactNode; act?: ReactNode }) => <div className="panel-nothing"><EmptyState {...its} /></div>;
