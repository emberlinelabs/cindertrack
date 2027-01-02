import type { ReactNode } from 'react';
import './scroll-area.css';

/** What rolls in itself, the browser's own way, and fades at an edge behind which there is more. How high it may be says whoever holds it. `name`: for one without anything to press in it, so that the keyboard can come to it and roll it. */
export const ScrollArea = ({ name, children }: { name?: string; children: ReactNode }) => <div className="scroll-area" {...(name && { role: 'region', 'aria-label': name, tabIndex: 0 })}>{children}</div>;
