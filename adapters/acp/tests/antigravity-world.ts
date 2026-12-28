import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';

import { lookFor } from '../programs.ts';
import { geminiServer } from './gemini-server.ts';
import { newFolder } from './help.ts';

/** A home of its own for Antigravity's real program, with a stand-in for the Gemini API and nobody's account. */

/** `agy` itself, where it is installed. */
const agy = lookFor('agy', process.env);
export const skip = agy === null || process.platform === 'win32' ? 'agy is not installed' : false;

export const standIn = await geminiServer();
after(() => standIn.close());
export const home = realpathSync(newFolder());
const own = path.join(home, '.gemini/antigravity-cli');
/** The person's own. */
export const settings = path.join(own, 'settings.json');
mkdirSync(path.join(own, 'cache'), { recursive: true });
// A person who has used it before, with a key and no account.
writeFileSync(settings, JSON.stringify({ modelProvider: 'gemini' }));
writeFileSync(path.join(own, 'cache/onboarding.json'), JSON.stringify({ consumerOnboardingComplete: true, onboardingComplete: true }));
mkdirSync(path.join(home, 'bin'));
mkdirSync(path.join(home, 'tmp'));
/** On a Mac nothing of the person's own can be reached, whatever the program tries: not its data, not the keychain, not the network. */
const real = os.homedir();
const fence = `(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote ip "localhost:*"))
(deny file-read* file-write* ${['.gemini', '.antigravity', 'Library/Keychains'].map((name) => `(subpath ${JSON.stringify(path.join(real, name))})`).join(' ')})
(deny mach-lookup ${['com.apple.SecurityServer', 'com.apple.securityd', 'com.apple.securityd.xpc', 'com.apple.secd'].map((name) => `(global-name "${name}")`).join(' ')})`;
writeFileSync(path.join(home, 'fence.sb'), fence);
writeFileSync(path.join(home, 'bin/agy'), `#!/bin/sh\nexec ${process.platform === 'darwin' ? `sandbox-exec -f "${home}/fence.sb" ` : ''}"${agy}" "$@"\n`, { mode: 0o755 });
export const environment = {
  HOME: home, TMPDIR: path.join(home, 'tmp'), PATH: `${path.join(home, 'bin')}:/usr/bin:/bin:/usr/sbin:/sbin`, GEMINI_API_KEY: 'none', GOOGLE_GEMINI_BASE_URL: standIn.address,
  HTTPS_PROXY: standIn.address, HTTP_PROXY: standIn.address, NO_PROXY: 'localhost,127.0.0.1',
  AGY_CLI_DISABLE_AUTO_UPDATE: '1', ANTIGRAVITY_DISABLE_TELEMETRY: '1', AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1',
};
