// Loaded first by the core of the made-up world and by its runners (`world.ts` says so in `NODE_OPTIONS`). It gives them the world's clock, and
// puts the scripted agent in the place of the three with code of their own. Nothing of the app is changed for it.
import { openSync, readSync } from 'node:fs';
import { registerHooks } from 'node:module';

const { CINDERTRACK_DEMO_CLOCK: file } = process.env;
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

const replaced = /\/adapters\/(claude|codex|pi)\/index\.ts$/;
registerHooks({
  resolve(name, context, next) {
    const found = next(name, context);
    return replaced.test(found.url) ? { ...found, url: new URL('./agents.ts', import.meta.url).href } : found;
  },
});
