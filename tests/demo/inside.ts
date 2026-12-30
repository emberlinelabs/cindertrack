// Loaded first by the core of the made-up world and by its runners (`world.ts` says so in `NODE_OPTIONS`). It gives them the world's clock, and
// puts the scripted agent in the place of the three with code of their own. Nothing of the app is changed for it.
// How new the agents could be stands in `newest.json` beside the book, as {"@openai/codex": "9.0.0"}: without it nobody says it, for nobody outside is asked.
import { openSync, readFileSync, readSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';

const { CINDERTRACK_DEMO_CLOCK: file, CINDERTRACK_DEMO_BOOK: book, CINDERTRACK_DEMO_MORE: more } = process.env;
if (file) {
  // How far the world is from now, in milliseconds and 16 characters: so its chats can lie days back although it was made a moment ago.
  const clock = openSync(file, 'r');
  const away = Buffer.alloc(16);
  const real = Date.now;
  Date.now = () => {
    readSync(clock, away, 0, 16, 0);
    return real() + Number(away.toString('latin1'));
  };
  globalThis.Date = new Proxy(Date, { construct: (its, args, self) => Reflect.construct(its, args.length ? args : [Date.now()], self) });
}

const replaced = more ? /\/adapters\/(claude|codex|pi|acp)\/index\.ts$/ : /\/adapters\/(claude|codex|pi)\/index\.ts$/;
registerHooks({
  resolve(name, context, next) {
    const found = next(name, context);
    // `agents.ts` itself still gets the real one, for the agents that it has no lines for.
    return replaced.test(found.url) && !context.parentURL?.endsWith('/tests/demo/agents.ts') ? { ...found, url: new URL('./agents.ts', import.meta.url).href } : found;
  },
});

const outside = globalThis.fetch;
globalThis.fetch = async (to, how) => {
  const { host, pathname } = new URL(to instanceof Request ? to.url : to);
  if (!['registry.npmjs.org', 'formulae.brew.sh', 'api.github.com'].includes(host)) return outside(to, how);
  try {
    const version = JSON.parse(readFileSync(path.join(path.dirname(book!), 'newest.json'), 'utf8'))[pathname.slice(1).replace(/\/latest$/, '')];
    return version ? Response.json({ version }) : new Response(null, { status: 404 });
  } catch {
    return new Response(null, { status: 404 });
  }
};
