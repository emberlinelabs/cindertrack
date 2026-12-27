// A home folder and a project of their own, and the routes as the web calls them.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { TestContext } from 'node:test';
import type { Device } from '../../live/ports.ts';
import { Refusal } from '../../refusal.ts';
import type { RunSeen } from '../../sign-in.ts';
import type { RunProgram } from '../plugins.ts';
import { agentFileRoutes } from '../routes.ts';

export function openHome(t: TestContext, options: { run?: RunProgram; runSeen?: RunSeen; environment?: NodeJS.ProcessEnv; letsLoad?: () => boolean } = {}) {
  const top = realpathSync(mkdtempSync(path.join(tmpdir(), 'agent-files-')));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  const home = path.join(top, 'home');
  const shop = path.join(top, 'shop');
  const data = path.join(top, 'data');
  for (const folder of [home, shop, data]) mkdirSync(folder);
  const world = { home, data, environment: { PATH: process.env.PATH, HOME: home, ...options.environment }, projectFolder: (id: string) => (id === 'shop' ? shop : null), projects: () => ['shop', 'gone'] };
  const routes = agentFileRoutes({ world, ...(options.letsLoad && { trust: { letsLoad: options.letsLoad, byHand: async (_, work) => work() } }), ...(options.run && { run: options.run }), ...(options.runSeen && { runSeen: options.runSeen }) });

  async function call(method: 'GET' | 'POST', where: string, body?: unknown): Promise<any> {
    const url = new URL(`/api/agent-files/${where}`, 'http://x');
    const given = url.pathname.split('/');
    for (const route of routes) {
      const parts = route.path.split('/');
      if (route.method !== method || parts.length !== given.length || !parts.every((part, index) => part.startsWith(':') || part === given[index])) continue;
      const params = Object.fromEntries(parts.flatMap((part, index) => (part.startsWith(':') ? [[part.slice(1), given[index]!]] : [])));
      const asked = { params, query: url.searchParams, body: body && JSON.parse(JSON.stringify(body)), userAgent: undefined, outlive() {}, isPage: false, address: '', sent: Readable.from([]), headers: {}, gone: new AbortController().signal };
      try {
        return JSON.parse(JSON.stringify((await route.run(asked, {} as Device)).body));
      } catch (error) {
        if (error instanceof Refusal) return { refused: error.code, text: error.text };
        throw error;
      }
    }
    throw new Error(`No route for ${method} ${where}`);
  }
  return {
    top, home, shop, data, world,
    write(file: string, text: string): string {
      const whole = path.join(top, file);
      mkdirSync(path.dirname(whole), { recursive: true });
      writeFileSync(whole, text);
      return whole;
    },
    read: (file: string) => readFileSync(path.join(top, file), 'utf8'),
    get: (where: string) => call('GET', where),
    post: (where: string, body: Record<string, unknown> = {}) => call('POST', where, body),
  };
}
export const skill = (name: string, about = `About ${name}.`) => `---\nname: ${name}\ndescription: ${about}\n---\n\nDo it.\n`;
