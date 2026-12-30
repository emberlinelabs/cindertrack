// Other computers for the pictures. A demo world has none, so what the core would say of them is put into the page, which asks for it once.
import type { Page, Route } from 'playwright-core';
import type { Machine } from '../../protocol/machines.ts';
import type { Agent, Agents } from '../../protocol/services.ts';

const machine = (id: string, name: string, state: Machine['state'], more: Partial<Machine> = {}): Machine => ({
  id, name, host: name, way: 'app', state, seenAt: null, words: '', fingerprint: null, there: null, offers: null, brings: null, noNode: null, putting: null, callback: null, distro: null, ...more,
});
const machines = [
  machine('studiostudio', 'studio', 'on', { host: 'sam@studio.example', there: { version: '0.2.1', node: '24.24.0' } }),
  machine('cellarcellar', 'cellar', 'no-app', { offers: '0.2.1', there: { version: null, node: null }, brings: { node: '24.24.0', bytes: 58_000_000 } }),
  machine('officeoffice', 'office-pc', 'pick-distro', { distro: { all: ['Ubuntu-24.04', 'Debian'], its: null } }),
  machine('atticattic00', 'attic', 'putting', { putting: { step: 'send-node', done: 23_000_000, all: 58_000_000 } }),
];
/** How the first agents of the world stand on the other computer. */
const there: Partial<Agent>[] = [
  { signedIn: true, account: 'sam@harbour.example' }, { signedIn: false, toDo: { command: 'codex login' } }, { signedIn: false, toDo: { command: 'pi auth login <provider>' } },
];

/** What the page asks for once more is answered by `put`, until `then` has come to its end. */
async function played(page: Page, put: Record<string, (route: Route) => Promise<void>>, then: () => Promise<unknown>): Promise<void> {
  for (const [where, answer] of Object.entries(put)) await page.route(where, answer);
  try {
    await page.reload();
    await then();
  } finally {
    for (const where of Object.keys(put)) await page.unroute(where);
  }
}
/** A sign-in that was pressed for, in a terminal of the world itself. Without a prompt at its end: that would name whoever takes the pictures. */
const line = 'clear; echo "Open this address to sign in:"; echo "https://auth.example/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback"; exec cat';
const signIn = (route: Route) => route.continue({
  url: new URL('/api/shells', route.request().url()).href, postData: JSON.stringify({ projectId: null, name: 'Sign in', line }), headers: { ...route.request().headers(), 'content-type': 'application/json' },
});
const said = async (page: Page, where: string): Promise<Agents> => (await Promise.all([page.waitForResponse(where), page.reload()]))[0].json();
const drawn = (page: Page) => page.locator('.agent-sign-in .xterm-rows, .agent-sign-in canvas').first().waitFor();

/** `signsIn`: with the second one signing in, and the browser on another device. */
export async function showMachines(page: Page, signsIn = false): Promise<void> {
  const its = await said(page, '**/api/agents');
  const callback = signsIn ? { address: 'http://localhost:1455/', isOpen: false } : null;
  await played(page, {
    '**/api/machines': (route) => route.fulfill({ json: { machines: machines.map((one, at) => (at === 0 ? { ...one, callback } : one)), hosts: ['harbour'], version: '0.2.1' } }),
    '**/api/machines/*/agents': (route) => route.fulfill({ json: { ...its, agents: its.agents.map((agent, at) => ({ ...agent, installed: at < there.length, ...there[at] })) } }),
    '**/api/machines/*/agents/glance': (route) => route.fulfill({ json: {} }),
    '**/api/machines/*/agents/*/sign-in': signIn,
  }, async () => {
    await page.locator('.machine-agent').first().waitFor();
    if (!signsIn) return;
    await page.locator('.machine-agent .button').first().click();
    await page.locator('.agent-sign-in form').waitFor();
    await drawn(page);
  });
}

/** A new chat whose agent is signed out, with its sign-in under way in the message box. */
export async function showSignedOut(page: Page): Promise<void> {
  const its = await said(page, '**/api/agents?*');
  await played(page, {
    '**/api/agents?*': (route) => route.fulfill({ json: { ...its, agents: its.agents.map((agent) => ({ ...agent, signedIn: false, toDo: { command: `${agent.id} login` } })) } }),
    '**/api/agents/*/sign-in': signIn,
  }, async () => {
    await page.locator('.composer .blocked .button').first().click();
    await drawn(page);
  });
}
