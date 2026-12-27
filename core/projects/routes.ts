import { ProjectAddWishSchema, ProjectNameWishSchema, ProjectOrderWishSchema } from '../../protocol/services.ts';
import { check, type Route } from '../http.ts';
import type { createClones } from './clones.ts';
import type { Projects } from './projects.ts';

export function projectRoutes({ projects, clones }: { projects: Projects; clones: ReturnType<typeof createClones> }): Route[] {
  return [
    { method: 'GET', path: '/api/projects', for: 'device', run: () => ({ body: { projects: projects.list(), clones: clones.list() } }) },
    {
      method: 'POST',
      path: '/api/projects',
      for: 'device',
      async run({ body }) {
        const wish = check(ProjectAddWishSchema, body);
        if (wish.kind === 'clone') return { body: { clone: await clones.begin(wish.address, wish.parent, wish.name) } };
        if (wish.kind === 'loose') return { body: { project: await projects.loose() } };
        return { body: { project: wish.kind === 'new' ? await projects.make(wish.parent, wish.name) : await projects.add(wish.path) } };
      },
    },
    {
      method: 'POST', path: '/api/projects/order', for: 'device',
      run({ body }) {
        projects.order(check(ProjectOrderWishSchema, body).ids);
        return { body: { projects: projects.list(), clones: clones.list() } };
      },
    },
    { method: 'GET', path: '/api/projects/:id', for: 'device', run: async ({ params, query }) => ({ body: await projects.state(params.id!, query.get('chat')) }) },
    { method: 'POST', path: '/api/projects/:id', for: 'device', run: ({ params, body }) => ({ body: { project: projects.dress(params.id!, check(ProjectNameWishSchema, body)) } }) },
    { method: 'POST', path: '/api/projects/:id/back', for: 'device', run: ({ params }) => ({ body: { project: projects.putBack(params.id!) } }) },
    {
      method: 'DELETE',
      path: '/api/projects/:id',
      for: 'device',
      run({ params }) {
        projects.takeOff(params.id!);
        return {};
      },
    },
    {
      method: 'DELETE',
      path: '/api/clones/:id',
      for: 'device',
      run({ params }) {
        clones.cancel(params.id!);
        return {};
      },
    },
    { method: 'GET', path: '/api/folders', for: 'device', run: async ({ query }) => ({ body: await projects.folders(query.get('path')) }) },
  ];
}
