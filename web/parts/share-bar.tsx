import type { ComponentProps } from 'react';
import './share-bar.css';

/** How much of a thing is done, from 0 to 1. Its number stands beside it: `aria-hidden` where that says it all. */
export const ShareBar = (its: Omit<ComponentProps<'progress'>, 'max' | 'className'>) => <progress {...its} className="share-bar" max={1} />;
