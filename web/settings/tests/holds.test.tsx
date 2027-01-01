// @vitest-environment node
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';

const root = path.join(import.meta.dirname, '../..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

/** A heading of these stands there only at times, or says nothing to look for: with one agent, one key, one server or one skill open, or once something was archived. What is always there for somebody is no exception. */
const atTimes = [
  'settings.newer.out', 'settings.newer.app', 'settings.newer.byItself', 'settings.newer.before', 'settings.habits.name', 'settings.webhooks.key', 'settings.agent.before', 'settings.agent.command', 'settings.credits.bound', 'settings.credits.given', 'settings.credits.ends', 'settings.limits.credits',
  'desk.copies.would', 'desk.helpers.on', 'settings.scope', 'desk.field.for', 'desk.servers.of', 'desk.whoHas', 'desk.servers.folder', 'desk.skills.of', 'desk.leftBehind', 'desk.prompts.send', 'desk.where', 'desk.words',
  'settings.api.projects', 'settings.api.made', 'settings.people.gone', 'schedule.agent', 'settings.space.clearedName', 'settings.credits.how',
  // Rows of what one fills in to add something, there only while it is open.
  'settings.agent.by', 'settings.api.budget', 'settings.api.end', 'settings.api.wait', 'settings.api.push', 'settings.api.free', 'settings.machines.fromConfig', 'settings.rules.decision', 'settings.rules.for',
  'settings.people.withTerminal', 'settings.people.askFirst', 'settings.report.public', 'settings.webhooks.words', 'desk.hooks.when', 'desk.plugins.ofAgent', 'desk.plugins.what', 'desk.prompts.kind', 'desk.commands.key',
  'desk.servers.kind', 'desk.servers.stream', 'desk.servers.known',
  // On the page of one workflow, or where the models of one are chosen.
  'desk.field.name', 'settings.flow.plan', 'settings.flow.target', 'settings.flow.pictures', 'settings.flow.question', 'settings.flow.must', 'settings.flow.who', 'settings.flow.files',
];

test('every heading and every row of the settings is found by its name', () => {
  const held = new Set([...(read('settings/pages.tsx') + read('settings/settings.tsx')).matchAll(/'([a-z]\w*(?:\.[\w-]+)+)'/g)].map(([, key]) => key));
  const heads = globSync('settings/{,desk/}*.tsx', { cwd: root }).filter((file) => !/\/(?:pages|settings)\.tsx$/.test(file))
    .flatMap((file) => [...read(file).matchAll(/<(?:Part|Line|TextLine|Switch)\s+(?:key=\S+\s+)?(?:name|label)=\{t\('([\w.-]+)'/g)].map(([, key]) => key!));
  expect(heads.length).toBeGreaterThan(50);
  expect([...new Set(heads)].filter((key) => !held.has(key) && !atTimes.includes(key))).toEqual([]);
});
