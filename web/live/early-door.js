// Which core is there: the line needs the answer first of all (`key.ts`), and while the files of the page are still coming the way there and back costs
// no time. The build lays this behind `public/first.js`; without it `key.ts` asks by itself.
// It has 4 seconds, for the network of a phone that has just woken often swallows the first try; `key.ts` then asks again, with more patience.
globalThis.askedDoor = fetch('/api/door', { method: 'POST', signal: AbortSignal.timeout(4000) });
globalThis.askedDoor.catch(() => {});
