import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { SkillIdSchema } from '../../../protocol/goals.ts';
import { levels } from '../../goals/levels.ts';
import { version } from '../../version.ts';
import { asPreface, readSkill, skillsFor } from '../choose.ts';
import { fillShelf, ourSkills, shelfOf } from '../shelf.ts';

const ids = SkillIdSchema.options;
const allOn = Object.fromEntries(ids.map((id) => [id, true])) as Record<(typeof ids)[number], boolean>;

function world(t: TestContext) {
  const home = mkdtempSync(path.join(tmpdir(), 'skills-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const project = path.join(home, 'project');
  mkdirSync(project);
  const shelf = shelfOf(path.join(home, 'data'));
  fillShelf(shelf);
  const write = (folder: string, text = '---\nname: x\ndescription: Its own.\n---\n\nDo it our way.\n') => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'SKILL.md'), text);
    return folder;
  };
  return { home, project, shelf, write };
}

test('five skills, each short, each listed in a line, none tied to one provider or to another skill', (t) => {
  for (const id of ids) {
    const text = readFileSync(path.join(ourSkills, id, 'SKILL.md'), 'utf8');
    const { name, description, body } = readSkill(path.join(ourSkills, id));
    assert.equal(name, id);
    const listing = JSON.stringify({ name, description }).length / 3.6;
    t.diagnostic(`${id}: ${Math.round(text.length / 3.6)} tokens, listed with ${Math.round(listing)}`);
    assert.ok(text.length / 3.6 < 900, id);
    assert.ok(listing < 80, id);
    assert.match(body, /^# /);
    assert.doesNotMatch(text, /claude|codex|anthropic|openai|gemini|cursor|copilot|\bpi\b/i, id);
    assert.doesNotMatch(text, /helper|delegat|sub.?agent|goal_|mcp/i, id);
    for (const other of ids) if (other !== id && other.includes('-')) assert.ok(!text.includes(other), `${id} speaks of ${other}`);
  }
});

test('how to draw is told by a skill of its own, given with the tools and read only when something is drawn', (t) => {
  const { shelf, project, write } = world(t);
  const way = { ...levels.saver, surfaces: true };
  const text = readFileSync(path.join(shelf.ours, 'draw/SKILL.md'), 'utf8');
  t.diagnostic(`draw: ${Math.round(text.length / 3.6)} tokens`);
  assert.ok(text.length / 3.6 < 960);
  const { name, description } = readSkill(path.join(shelf.ours, 'draw'));
  assert.equal(name, 'draw');
  assert.ok(JSON.stringify({ name, description }).length / 3.6 < 80);
  assert.doesNotMatch(text, /claude|codex|anthropic|openai|gemini|cursor|copilot|\bpi\b/i);
  // One of the repository tells of something else.
  write(path.join(project, '.claude/skills/draw'));
  const given = skillsFor(way, { path: project }, shelf);
  assert.deepEqual(given.at(-1), { id: 'draw', folder: path.join(shelf.ours, 'draw'), from: 'ours' });
  const words = asPreface(given)!;
  assert.ok(words.includes(`Read ${path.join(shelf.ours, 'draw/SKILL.md')} before`) && !words.includes('A screen of your own'));
  assert.ok(skillsFor(levels.saver, { path: project }, shelf).every(({ id }) => id !== 'draw'));
  assert.deepEqual(skillsFor({ ...levels.plain, surfaces: true }, { path: project }, shelf).map(({ id }) => id), ['draw'], 'it goes with its tools, not with goals');
});

test('they are laid out by version, and a changed text of the same version is laid out again', (t) => {
  const { shelf, home } = world(t);
  assert.deepEqual(shelf, { ours: path.join(home, 'data/skills', version), own: path.join(home, 'data/skills/own') });
  const file = path.join(shelf.ours, 'lean/SKILL.md');
  const fresh = readFileSync(path.join(ourSkills, 'lean/SKILL.md'), 'utf8');
  assert.equal(readFileSync(file, 'utf8'), fresh);
  writeFileSync(file, 'half a te');
  fillShelf(shelf);
  assert.equal(readFileSync(file, 'utf8'), fresh);
});

test('only what is switched on is given', (t) => {
  const { shelf, project } = world(t);
  assert.deepEqual(skillsFor(levels.saver, { path: project }, shelf), [
    { id: 'lean', folder: path.join(shelf.ours, 'lean'), from: 'ours' },
    { id: 'land', folder: path.join(shelf.ours, 'land'), from: 'ours' },
  ]);
  assert.deepEqual(skillsFor({ skills: {} as typeof allOn }, { path: project }, shelf), []);
});

test('an edited copy of the person wins over ours and outlives an update', (t) => {
  const { shelf, project, write } = world(t);
  const mine = write(path.join(shelf.own, 'lean'), 'My own words.');
  mkdirSync(path.join(shelf.own, 'land'), { recursive: true });
  fillShelf(shelf);
  fillShelf({ ...shelf, ours: path.join(path.dirname(shelf.ours), '99.0.0') });
  assert.equal(readFileSync(path.join(mine, 'SKILL.md'), 'utf8'), 'My own words.');
  assert.deepEqual(skillsFor(levels.saver, { path: project }, shelf).map(({ id, from }) => [id, from]), [['lean', 'own'], ['land', 'ours']], 'an empty folder is no skill');
});

test('a skill of the repository for the same purpose wins over both', (t) => {
  const { shelf, home, write } = world(t);
  write(path.join(shelf.own, 'try-it'));
  for (const [folder, id] of [['.claude/skills/verify', 'try-it'], ['.agents/skills/verify', 'try-it'], ['.claude/skills/review', 'read-again'], ['.agents/skills/ship', 'land'], ['.agents/skills/explain', 'explain']] as const) {
    const project = path.join(home, folder.replaceAll('/', '-'));
    const its = write(path.join(project, folder));
    const given = skillsFor({ skills: allOn }, { path: project }, shelf);
    assert.equal(given.length, ids.length);
    const at = ids.indexOf(id);
    assert.deepEqual(given[at], { id: path.basename(folder), folder: its, from: 'repository' });
    assert.ok(given.every(({ from }, one) => one === at || from !== 'repository'));
    const off = skillsFor({ skills: { ...allOn, [id]: false } }, { path: project }, shelf);
    assert.ok(off.every(({ from }) => from !== 'repository'), 'switched off is switched off, whoever wrote it');
  }
});

test('for an agent that takes words only, ours are written out and one of the repository is pointed to', (t) => {
  const { shelf, project, write } = world(t);
  assert.equal(asPreface([]), null);
  const its = write(path.join(project, '.agents/skills/verify'), '---\nname: verify\ndescription: >\n  Check the app\n  in a browser.\nother: x\n---\nLong words.\n');
  const text = asPreface(skillsFor({ skills: { ...allOn, land: false, explain: false } }, { path: project }, shelf))!;
  assert.match(text, /^Skills for some kinds of work\..* it is not installed, so do not try to load it by its name/);
  assert.match(text, /The smallest change that fully does it/);
  assert.ok(text.includes(`Check the app in a browser. Read ${path.join(its, 'SKILL.md')}`));
  assert.doesNotMatch(text, /Long words|^---|name: lean/m);
  assert.doesNotMatch(text, /landing|drawing/i);
});

test('front matter is read in the ways people write it', (t) => {
  const { home, write } = world(t);
  const read = (text: string) => readSkill(write(path.join(home, 'some'), text));
  assert.deepEqual(read('No front matter.\n'), { name: 'some', description: '', body: 'No front matter.' });
  assert.equal(read('---\r\nname: "a"\r\ndescription: \'One: two\'\r\n---\r\nBody').description, 'One: two');
  assert.equal(read('---\nname: a\ndescription: |-\n  One\n  two\n---\nBody').description, 'One two');
  assert.equal(read('---\nname: a\n---\nBody\n---\nmore').body, 'Body\n---\nmore');
});
