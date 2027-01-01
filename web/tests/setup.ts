import { configure } from '@testing-library/dom';
import { setLanguage, wantWords } from '../words/words.ts';

// What a test waits for may take longer on a slow computer; the limit only says when it counts as never.
configure({ asyncUtilTimeout: 4000 });

// Every text is there, in whatever language a test sets.
void wantWords(2);
if (typeof document !== 'undefined') await setLanguage('en');

// The page of the tests has no popover yet: what is over the page is there and gone, and says so.
if (typeof HTMLElement !== 'undefined' && !('showPopover' in HTMLElement.prototype)) {
  const tell = (it: HTMLElement, newState: 'open' | 'closed') => it.dispatchEvent(Object.assign(new Event('toggle'), { oldState: newState === 'open' ? 'closed' : 'open', newState }));
  Object.assign(HTMLElement.prototype, {
    showPopover(this: HTMLElement) { this.dataset.shown = ''; tell(this, 'open'); },
    hidePopover(this: HTMLElement) {
      if (!('shown' in this.dataset)) return;
      delete this.dataset.shown;
      tell(this, 'closed');
    },
  });
}

// As in Chrome since it gives back when it has scrolled: an effect that hands this on takes the page down when it is left.
if (typeof Element !== 'undefined') Element.prototype.scrollIntoView = () => Promise.resolve() as never;
