// Which core is there: the line needs the answer first of all (`key.ts`), and while the files of the page are still coming the way there and back costs
// no time. The build lays this behind `public/first.js`; without it `key.ts` asks by itself.
globalThis.askedDoor = fetch('/api/door', { method: 'POST', signal: AbortSignal.timeout(10_000) });
globalThis.askedDoor.catch(() => {});
