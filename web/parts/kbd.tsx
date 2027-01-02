import { keyWords } from '../frame/keys.ts';
import './kbd.css';

/** A key, or several held together, as they stand on this person's keyboard: "⌘K" reads "Ctrl K" away from a Mac. `quiet`: what stands beside it says it already. */
export const Kbd = ({ children, quiet }: { children: string; quiet?: boolean }) => <kbd className="kbd" dir="ltr" aria-hidden={quiet || undefined}>{keyWords(children)}</kbd>;
