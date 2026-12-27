// The core and Vite in one process, so that one Ctrl+C ends both.
import { createServer } from 'vite';
import { readStartOptions } from './core/start-options.ts';

// Pages of Vite stand at another port, which the core has to know before it starts.
const page = 'http://localhost:5173';
process.env.CINDERTRACK_ADDRESSES = [process.env.CINDERTRACK_ADDRESSES, page].filter(Boolean).join(',');
const { port } = readStartOptions(process.env);
await import('./core/main.ts');

const core = `http://127.0.0.1:${port}`;
const vite = await createServer({
  // Else it writes a copy of its settings into node_modules, `node --watch` sees a new file, and all of this begins again, once a second.
  configLoader: 'native',
  server: { port: 5173, strictPort: true, proxy: { '/health': core, '/api': core, '^/live(/[a-z]+)?$': { target: core, ws: true }, '^/shells(/[a-z0-9]{12})?$': { target: core, ws: true } } },
});
await vite.listen();
vite.printUrls();
