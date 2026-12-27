import type { ReactNode } from 'react';
import { t } from '../words/words.ts';
import { addressOf } from './place.ts';

/** The logo on its tile, the same file the browser and the phone show. */
export const Brand = () => <img className="brand" src="/icon.svg" width="24" height="24" alt="" />;

/** The logo leads to the home page, from wherever one is; `children`: what stands beside it. */
export const BrandHome = ({ children }: { children?: ReactNode }) => <a className="brand-home" href={addressOf({ view: 'new' })} aria-label={t('frame.toHome')}><Brand />{children}</a>;

/** The same without its tile, for a page that is a picture itself: the track in the ink of the page, the ember in its fire. `asks`: somebody waits for the person, and the ember blinks. */
export const BrandMark = ({ asks }: { asks?: boolean }) => (
  <svg className="brand-mark" viewBox="0 0 48 48" data-asks={asks || undefined} aria-hidden="true">
    <defs>
      <linearGradient id="brand-ember"><stop data-hot /><stop offset="1" /></linearGradient>
    </defs>
    <g transform="translate(1.25 1.6) scale(0.7)">
      <path d="M44.75 19.25H28a12.75 12.75 0 0 0 0 25.5h.01" />
      <rect x="35.25" y="41.5" width="17.75" height="6.5" rx="3.25" fill="url(#brand-ember)" />
    </g>
  </svg>
);
