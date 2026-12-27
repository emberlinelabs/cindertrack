const ours = 'https://github.com/emberlinelabs/cindertrack';
/** On GitHub, for only there are the pictures. */
export const guides = `${ours}/blob/main/docs/guide/README.md`;
const page = `${ours}/issues/new`;
/** Letters of an address. GitHub fails from 7,000 on where nobody is signed in yet, and refuses 8,200. */
// shortcut: the desktop app on Windows hands no address of over 2,081 to the browser; cut it there too once that app is tried.
const most = 6000;

/** The same heads as in `.github/ISSUE_TEMPLATE/bug.md`. */
export const heads = { what: '### What happened, and what did you expect', about: '### Versions and log' };

/** What was written and what goes with it, as one text for the issue. */
export const issueOf = (what: string, about: string): string => [heads.what, what.trim(), heads.about, `~~~text\n${about.trim()}\n~~~`].filter(Boolean).join('\n\n');

const addressOf = (what: string, about: string) => `${page}?${new URLSearchParams({ title: [...what.trim().split('\n')[0]!].slice(0, 80).join(''), body: issueOf(what, about) })}`;

/** Where GitHub has the text filled in. `isAll` false: only what an address can hold, without the oldest lines of the log, or with nothing at all. */
export function reportLink(what: string, about: string): { address: string; isAll: boolean } {
  const address = addressOf(what, about);
  if (address.length <= most) return { address, isAll: true };
  // The versions stand before the first empty line.
  const [versions = '', ...log] = about.split('\n\n');
  const lines = log.join('\n\n').split('\n');
  while (lines.length > 0) {
    lines.shift();
    const shorter = addressOf(what, [versions, lines.join('\n')].join('\n\n'));
    if (shorter.length <= most) return { address: shorter, isAll: false };
  }
  return { address: page, isAll: false };
}
