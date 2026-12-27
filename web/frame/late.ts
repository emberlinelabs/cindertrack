import { loadAnew } from '../live/ask.ts';
import { LostForGood, untilThere } from '../live/until-there.ts';
import { said, wantWords, type Part } from '../words/words.ts';

/** What is loaded only when it is wanted, with the texts it says. Every `import()` of something with texts goes through here [test]. */
export const late = <T>(load: () => Promise<T>, part: Part = 2): Promise<T> => Promise.all([untilThere(load, true), wantWords(part)]).then(([piece]) => piece, (error) => {
  throw error instanceof LostForGood ? new LostForGood(said(loadAnew)) : error;
});
