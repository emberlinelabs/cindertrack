import { Refusal } from '../refusal.ts';
import type { Server } from '../../adapters/server-forms.ts';

/** Secrets of a tool server stay in the core. What goes out has dots in their place, and dots that come back mean the old value. */

const dots = '••••••';
/** Its last two letters, to tell two keys apart. Of a short one they would give too much away. */
const mask = (secret: string) => dots + (secret.length < 8 ? '' : secret.slice(-2));

const secretName = /(?:^|[^a-z])(?:pat|pin|pwd|sig|jwt|sid)(?:$|[^a-z])|key|token|secret|passw|passphrase|auth|bearer|credential|cookie|session|signature|private/i;
const known = /^(?:sk|pk|rk|ghp|gho|ghu|ghs|ghr|glpat|xox[a-z]|xapp|npm|hf|AKIA|ASIA|AIza|ya29|eyJ|github_pat|dop_v1|shpat|whsec|lin_api|ntn|secret)[-_.A-Za-z0-9]{10,}/;
/** Long and mixed, as nobody writes a name. */
/** Some computers have such names in their paths. */
const isPath = (text: string) => /^(?:~|\.{0,2})\/(?:[^/]+\/){2}/.test(text);
const isMixed = (part: string) => /^[\w+=~.-]{20,}$/.test(part) && /\d/.test(part) && /[A-Za-z]/.test(part);
const isRandom = (text: string) => !isPath(text) && text.split('/').some((part) => isMixed(part) && !/^[a-z]+(?:[-_.][a-z0-9]{1,12}){2,}$/.test(part));
const looksSecret = (text: string) => known.test(text) || isRandom(text) || /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(text);
/** Only names of variables, perhaps with the kind of a token before: that is no secret. */
const isOnlyNamed = (text: string) => /^(?:(?:Bearer|Basic|Token) )?(?:\$\{\w+(?::-)?\})+$/i.test(text) || text === '';

interface Hidden {
  shown: Server;
  /** Every secret behind its dots. */
  behind: Map<string, Set<string>>;
}

export function hide(server: Server): Hidden {
  const behind: Hidden['behind'] = new Map();
  const cover = (secret: string) => {
    if (isOnlyNamed(secret)) return secret;
    const shown = mask(secret);
    behind.set(shown, (behind.get(shown) ?? new Set()).add(secret));
    return shown;
  };
  // Nobody knows by the name alone what a server takes for a secret, so all of these are covered.
  const all = (values: Record<string, string>) => Object.fromEntries(Object.entries(values).map(([name, value]) => [name, cover(value)]));
  const args = (list: string[]) =>
    list.map((arg, index) => {
      const [, name, value] = /^(-{0,2}[\w.-]+[=:]\s*)([^]+)$/.exec(arg) ?? [];
      if (/^https?:\/\//.test(arg)) return address(arg, cover);
      if (name && value) return secretName.test(name) || looksSecret(value) ? name + cover(value) : /^https?:\/\//.test(value) ? name + address(value, cover) : arg;
      if (/\s/.test(arg)) return line(arg, cover);
      const before = list[index - 1] ?? '';
      return (/^--?[\w-]+$/.test(before) && secretName.test(before) && !arg.startsWith('-')) || looksSecret(arg) ? cover(arg) : arg;
    });
  return {
    shown: {
      ...server,
      ...(server.args && { args: args(server.args) }),
      ...(server.env && { env: all(server.env) }),
      ...(server.headers && { headers: all(server.headers) }),
      ...(server.address !== undefined && { address: address(server.address, cover) }),
    },
    behind,
  };
}

/** A whole line for a shell, or for a header: what follows a telling name or a "Bearer", and words that look like a key. */
const line = (text: string, cover: (secret: string) => string): string =>
  text
    .replace(/(\b(?:Bearer|Basic|Token)\s+)([^\s"';]+)/gi, (_, before, secret) => before + cover(secret))
    .replace(/(--?[\w-]+\s+|[\w.-]+[=:]\s*)(["']?)([^\s"';]+)/g, (all, name, quote, value) =>
      !value.includes('•') && !/^(?:Bearer|Basic|Token)$/i.test(value) && secretName.test(name) ? name + quote + cover(value) : all,
    )
    .replace(/[^\s"'=;]+/g, (word) => (!word.includes('•') && looksSecret(word) ? cover(word) : word));

/** The password before the "@", what is asked with a telling name, and parts of the path that look like a key. */
function address(text: string, cover: (secret: string) => string): string {
  const [, start = '', person = '', host = '', where = '', query = ''] = /^(\w+:\/\/)?([^/?#@]*@)?([^/?#]*)([^?#]*)([^]*)$/.exec(text) ?? [];
  const [name, ...password] = person.slice(0, -1).split(':');
  const shown = password.length > 0 ? `${name}:${cover(password.join(':'))}@` : person && looksSecret(name!) ? `${cover(name!)}@` : person;
  const parts = where.split('/').map((part) => (looksSecret(part) ? cover(part) : part));
  const asked = query.replace(/([?&#])([^=&#]+)=([^&#]+)/g, (_, sign, key, value) => `${sign}${key}=${secretName.test(key) || looksSecret(value) ? cover(value) : value}`);
  return start + shown + host + parts.join('/') + asked;
}

/** Puts the old secrets back where dots came back. A secret the core cannot tell for sure is refused, never guessed. */
export function reveal(sent: Server, old: Server | null): Server {
  const { shown, behind } = old ? hide(old) : { shown: {} as Server, behind: new Map<string, Set<string>>() };
  const used = new Set<string>();
  const secretOf = (dotted: string): string => {
    const [secret, another] = behind.get(dotted) ?? [];
    if (secret === undefined || another !== undefined) throw unknownDots();
    used.add(secret);
    return secret;
  };
  const back = (text: string, before?: string, beforeShown?: string): string => {
    if (!text.includes('•') || (before !== undefined && text === beforeShown)) return before !== undefined && text === beforeShown ? before : text;
    return behind.has(text) ? secretOf(text) : text.replace(/•+(?:[^\s•/?&#@"';]{2}(?![^\s•/?&#@"';]))?/g, secretOf);
  };
  const all = (field: 'env' | 'headers') =>
    sent[field] && { [field]: Object.fromEntries(Object.entries(sent[field]).map(([name, value]) => [name, back(value, old?.[field]?.[name], shown[field]?.[name])])) };
  const whole: Server = {
    ...sent,
    ...(sent.command !== undefined && { command: back(sent.command) }),
    ...(sent.folder !== undefined && { folder: back(sent.folder) }),
    ...(sent.args && { args: sent.args.map((arg, index) => back(arg, old?.args?.[index], shown.args?.[index])) }),
    ...all('env'),
    ...all('headers'),
    ...(sent.address !== undefined && { address: back(sent.address, old?.address, shown.address) }),
  };
  // Dots moved to a place where the secret would be shown the next time, such as the name of an argument.
  const covered = new Set([...hide(whole).behind.values()].flatMap((some) => [...some]));
  const stands = JSON.stringify(hide(whole).shown);
  if ([...used].some((secret) => !covered.has(secret) || stands.includes(JSON.stringify(secret).slice(1, -1)))) throw unknownDots();
  return whole;
}

const unknownDots = () => new Refusal(400, 'dots', 'The dots stand for a secret that is not known here, or that would be seen there. Write it out.');

/** Takes every secret of the server out of words that others wrote, such as what it prints when it fails. */
export function without(words: string, server: Server): string {
  const secrets = [...hide(server).behind.values()].flatMap((some) => [...some]);
  return secrets.sort((a, b) => b.length - a.length).reduce((text, secret) => (secret.length < 4 ? text : text.replaceAll(secret, dots)), words);
}

/** What a shell, a desktop and Git set for every program. Their names only sound like a secret, and a value such as "ubuntu" stands in many texts. */
const ofDesktop = /^(?:old)?pwd$|^xauthority$|author_|_sock$|session(?!_?(?:token|key|secret|cookie))/i;
/** Takes out of words what looks like a secret among the values of an environment. Others, such as "true", are no secret. */
export function withoutSecrets(words: string, environment: NodeJS.ProcessEnv): string {
  const isNamedSo = (name: string, value: string) => secretName.test(name) && !(value === process.env[name] && ofDesktop.test(name));
  const secrets = Object.entries(environment).flatMap(([name, value]) => (value && value.length >= 6 && (isNamedSo(name, value) || looksSecret(value)) ? [value] : []));
  return secrets.sort((a, b) => b.length - a.length).reduce((text, secret) => text.replaceAll(secret, dots), words);
}
