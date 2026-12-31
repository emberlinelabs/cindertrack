/**
 * The page a link such as `cindertrack://chat/<id>` leads to, null for anything else. Any page of the web can offer such a link, so it only
 * ever shows a place: there is no link that writes, sends or starts something.
 */
export function placeOfLink(link: string): string | null {
  const [, view, id] = /^cindertrack:\/\/(chat|goal)\/([A-Za-z0-9_-]{1,64})\/?$/.exec(link) ?? [];
  return view ? `/${view}/${id}` : null;
}

/** What the page may be left for: the person's browser opens it. */
export function isForBrowser(address: string): boolean {
  return ['http:', 'https:', 'mailto:'].includes(URL.parse(address)?.protocol ?? '');
}

/** A screen an agent made, over the whole window: the one page of a CinderTrack that may go to the browser. One of another machine has that before its id (`protocol/machines.ts`). */
export const isScreen = (place: string): boolean => /^\/surface\/(?:[a-z0-9]{12}~)?[\w-]{1,64}\/full$/.test(place);

/** The address of a CinderTrack as a person writes it, with or without `https://`; null: none. */
export function addressOf(said: string): string | null {
  const text = said.trim();
  const at = URL.parse(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  return at && ['http:', 'https:'].includes(at.protocol) && at.hostname && !at.username && !at.password ? at.origin : null;
}

export const isOwn = (address: string, core: string): boolean => URL.parse(address)?.origin === core;
