import { SkillIdSchema } from '../../protocol/goals.ts';
import { SkillWordsWishSchema } from '../../protocol/services.ts';
import type { Topic } from '../../protocol/wire.ts';
import { check, type Route } from '../http.ts';
import type { Shelf } from './shelf.ts';
import { readWords, writeWords } from './words.ts';

/** The words of our skills, for the person to change. */
export function skillRoutes({ shelf, news }: { shelf: Shelf; news(...topics: Topic[]): void }): Route[] {
  const path = '/api/settings/skills/:id';
  return [
    { method: 'GET', path, for: 'device', run: ({ params }) => ({ body: readWords(shelf, check(SkillIdSchema, params.id)) }) },
    {
      method: 'POST',
      path,
      for: 'device',
      takes: 2 * 1024 * 1024,
      run({ params, body }) {
        const written = writeWords(shelf, check(SkillIdSchema, params.id), check(SkillWordsWishSchema, body));
        news('settings');
        return { body: written };
      },
    },
  ];
}
