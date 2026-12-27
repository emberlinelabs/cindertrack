import { z } from 'zod';

import type { BrowserOwn } from '../../protocol/browser.ts';
import { check, type Route } from '../http.ts';
import { Refusal } from '../refusal.ts';
import type { Settings } from '../settings.ts';
import type { Store } from '../store/open.ts';
import type { Browser } from './browser.ts';

const OpenSchema = z.object({ address: z.string().min(1).max(8000), window: z.number().int().optional() });
const StepSchema = z.object({ go: z.enum(['back', 'forward', 'reload', 'stop', 'take', 'give']) });
const PlaceSchema = z.object({ x: z.number(), y: z.number() });
const YesSchema = z.object({ yes: z.boolean() });
const OwnSchema = z.object({ allow: z.string().max(300), close: z.string().max(300), keepsCookies: z.boolean(), forAgents: z.boolean(), looks: z.boolean() }).partial();

/** What the person does with the browser. The pictures and their hands go over `/live/browser`. */
export function browserRoutes({ browser, store, settings }: { browser: Browser; store: Store; settings: Settings }): Route[] {
  const inProject = (projectId: string) => {
    if (!store.projects.list().some(({ id }) => id === projectId)) throw new Refusal(404, 'not-found', 'There is no such project.');
    return projectId;
  };
  const ownOf = (projectId: string): BrowserOwn => {
    const { allowed, keeps } = browser.own(projectId);
    return { allowed, keepsCookies: keeps, forAgents: settings.moreOf(projectId).browser, looks: settings.moreOf(projectId).looks };
  };
  const windowAt = '/api/browser/chats/:chat/windows/:window';
  const idOf = (params: Record<string, string>) => check(z.coerce.number().int(), params.window);

  return [
    {
      method: 'GET',
      path: '/api/browser/chats/:chat',
      for: 'device',
      run: async ({ params: { chat } }) => ({ body: { windows: await browser.lines(chat!), downloads: browser.downloads(chat!), refused: browser.refused(chat!) } }),
    },
    {
      method: 'POST',
      path: '/api/browser/chats/:chat/windows',
      for: 'device',
      async run({ params: { chat }, body }) {
        const { address, window: id } = check(OpenSchema, body);
        const window = await browser.open(chat!, address, 'person', id);
        return { body: { window: await browser.line(window) } };
      },
    },
    {
      method: 'POST',
      path: windowAt,
      for: 'device',
      async run({ params, body }) {
        const { go } = check(StepSchema, body);
        if (go === 'take' || go === 'give') browser.take(params.chat!, idOf(params), go === 'take');
        else await browser.step(params.chat!, idOf(params), go);
        return {};
      },
    },
    {
      method: 'DELETE',
      path: windowAt,
      for: 'device',
      async run({ params }) {
        await browser.close(params.chat!, idOf(params));
        return {};
      },
    },
    {
      // The answer goes into the message the person writes: the picture as its file, the words before theirs.
      method: 'POST',
      path: `${windowAt}/pick`,
      for: 'device',
      async run({ params, body }) {
        const { x, y } = check(PlaceSchema, body);
        return { body: { picked: await browser.pick(params.chat!, idOf(params), x, y) } };
      },
    },
    {
      method: 'POST',
      path: '/api/browser/chats/:chat/downloads/:id',
      for: 'device',
      run: async ({ params, body }) => ({ body: { file: await browser.answerDownload(params.chat!, params.id!, check(YesSchema, body).yes) } }),
    },
    { method: 'GET', path: '/api/browser/projects/:project', for: 'device', run: ({ params }) => ({ body: ownOf(inProject(params.project!)) }) },
    {
      method: 'POST',
      path: '/api/browser/projects/:project',
      for: 'device',
      async run({ params, body }) {
        const projectId = inProject(params.project!);
        const { allow, close, keepsCookies, forAgents, looks } = check(OwnSchema, body);
        if (allow) browser.allow(projectId, allow, true);
        if (close) browser.allow(projectId, close, false);
        if (keepsCookies !== undefined) await browser.keepCookies(projectId, keepsCookies);
        if (forAgents !== undefined) settings.changeMore(projectId, { browser: forAgents });
        if (looks !== undefined) settings.changeMore(projectId, { looks });
        return { body: ownOf(projectId) };
      },
    },
  ];
}
