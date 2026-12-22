import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, realpath, readdir, lstat, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { listCategories, parseVisibleSkills, renderVisibleSkills, linkAllSkills, writeSkillOverrides, assertDependenciesTicked, defaultOnSkills, readSkillSummary } from '../lib/skills.mjs';

async function makeHub() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'workflow-ui-'));
  const hubSkillsDir = path.join(root, 'hub', 'agents', 'skills');
  const skills = { planning: ['grill-with-docs', 'idea-refine'], building: ['implement'], tools: ['ai-hub-setup'] };
  for (const [category, names] of Object.entries(skills)) {
    for (const name of names) {
      await mkdir(path.join(hubSkillsDir, category, name), { recursive: true });
      await writeFile(path.join(hubSkillsDir, category, name, 'SKILL.md'), `# ${name}\n`);
    }
  }
  const dirs = {
    hubSkillsDir,
    agentsSkillsDir: path.join(root, 'home', '.agents', 'skills'),
    claudeSkillsDir: path.join(root, 'home', '.claude', 'skills'),
  };
  await mkdir(dirs.agentsSkillsDir, { recursive: true });
  await mkdir(dirs.claudeSkillsDir, { recursive: true });
  return { root, dirs };
}

async function linkedNames(dir) {
  const entries = await readdir(dir);
  const links = [];
  for (const entry of entries) if ((await lstat(path.join(dir, entry))).isSymbolicLink()) links.push(entry);
  return links.sort();
}

test('lists categories with their skills, skipping synced and folders without SKILL.md', async () => {
  const { dirs } = await makeHub();
  await mkdir(path.join(dirs.hubSkillsDir, 'synced', 'whatever'), { recursive: true });
  await writeFile(path.join(dirs.hubSkillsDir, 'synced', 'whatever', 'SKILL.md'), '');
  await mkdir(path.join(dirs.hubSkillsDir, 'planning', 'draft-without-skill-file'));
  assert.deepEqual(await listCategories(dirs.hubSkillsDir), [
    { name: 'building', skills: ['implement'] },
    { name: 'planning', skills: ['grill-with-docs', 'idea-refine'] },
    { name: 'tools', skills: ['ai-hub-setup'] },
  ]);
});

test('renders visible skills grouped by category and parses them back', () => {
  const categories = [
    { name: 'building', skills: ['implement'] },
    { name: 'planning', skills: ['grill-with-docs', 'idea-refine'] },
  ];
  const text = renderVisibleSkills(categories, ['grill-with-docs', 'implement']);
  assert.ok(text.includes('## building\n- implement\n'));
  assert.ok(text.includes('## planning\n- grill-with-docs\n'));
  assert.ok(!text.includes('idea-refine'));
  assert.deepEqual(parseVisibleSkills(text).sort(), ['grill-with-docs', 'implement']);
});

test('every hub skill gets an agents link to the hub folder and a claude link to the agents link', async () => {
  const { dirs } = await makeHub();
  const report = await linkAllSkills(dirs);
  const hubFolder = await realpath(path.join(dirs.hubSkillsDir, 'planning', 'grill-with-docs'));
  assert.equal(await realpath(path.join(dirs.agentsSkillsDir, 'grill-with-docs')), hubFolder);
  assert.equal(await realpath(path.join(dirs.claudeSkillsDir, 'grill-with-docs')), hubFolder);
  assert.deepEqual(await linkedNames(dirs.claudeSkillsDir), ['ai-hub-setup', 'grill-with-docs', 'idea-refine', 'implement']);
  assert.deepEqual(report.problems, []);
});

test('linking twice changes nothing', async () => {
  const { dirs } = await makeHub();
  await linkAllSkills(dirs);
  assert.deepEqual(await linkAllSkills(dirs), { linked: [], problems: [] });
});

test('a real folder where a link belongs is reported and left alone', async () => {
  const { dirs } = await makeHub();
  await mkdir(path.join(dirs.agentsSkillsDir, 'implement'));
  await writeFile(path.join(dirs.agentsSkillsDir, 'implement', 'SKILL.md'), 'local copy');
  await mkdir(path.join(dirs.claudeSkillsDir, 'idea-refine'));
  const report = await linkAllSkills(dirs);
  assert.equal(await readFile(path.join(dirs.agentsSkillsDir, 'implement', 'SKILL.md'), 'utf8'), 'local copy');
  assert.ok((await lstat(path.join(dirs.claudeSkillsDir, 'idea-refine'))).isDirectory());
  assert.deepEqual(report.problems.map((problem) => problem.skill).sort(), ['idea-refine', 'implement']);
});

test('a link that points outside the hub is reported and left alone', async () => {
  const { root, dirs } = await makeHub();
  const elsewhere = path.join(root, 'elsewhere');
  await mkdir(elsewhere);
  await symlink(elsewhere, path.join(dirs.agentsSkillsDir, 'idea-refine'), 'junction');
  const report = await linkAllSkills(dirs);
  assert.equal(await realpath(path.join(dirs.agentsSkillsDir, 'idea-refine')), await realpath(elsewhere));
  assert.deepEqual(report.problems.map((problem) => problem.skill), ['idea-refine']);
});

test('entries that are not hub skills are never touched', async () => {
  const { root, dirs } = await makeHub();
  const orcaSkill = path.join(root, 'orca-cli');
  await mkdir(orcaSkill);
  await symlink(orcaSkill, path.join(dirs.agentsSkillsDir, 'orca-cli'), 'junction');
  await mkdir(path.join(dirs.claudeSkillsDir, 'synced'));
  await linkAllSkills(dirs);
  assert.ok((await lstat(path.join(dirs.agentsSkillsDir, 'orca-cli'))).isSymbolicLink());
  assert.ok((await lstat(path.join(dirs.claudeSkillsDir, 'synced'))).isDirectory());
});

test('dangling links are recreated', async () => {
  const { root, dirs } = await makeHub();
  const gone = path.join(root, 'gone-implement');
  await mkdir(gone);
  await symlink(gone, path.join(dirs.agentsSkillsDir, 'implement'), 'junction');
  await rm(gone, { recursive: true });
  const report = await linkAllSkills(dirs);
  assert.equal(await realpath(path.join(dirs.agentsSkillsDir, 'implement')), await realpath(path.join(dirs.hubSkillsDir, 'building', 'implement')));
  assert.deepEqual(report.problems, []);
});

test('hidden skills get skillOverrides, visible and always-on skills do not, other settings stay', async () => {
  const { root, dirs } = await makeHub();
  const settingsFile = path.join(root, 'settings.json');
  await writeFile(settingsFile, JSON.stringify({ model: 'sonnet', skillOverrides: { 'plugin:thing': 'off', implement: 'user-invocable-only' } }));
  await writeSkillOverrides(settingsFile, await listCategories(dirs.hubSkillsDir), ['implement']);
  const settings = JSON.parse(await readFile(settingsFile, 'utf8'));
  assert.equal(settings.model, 'sonnet');
  assert.deepEqual(settings.skillOverrides, { 'plugin:thing': 'off', 'grill-with-docs': 'user-invocable-only', 'idea-refine': 'user-invocable-only' });
});

test('overrides are created when the settings file is missing', async () => {
  const { root, dirs } = await makeHub();
  const settingsFile = path.join(root, 'settings.json');
  await writeSkillOverrides(settingsFile, await listCategories(dirs.hubSkillsDir), []);
  assert.deepEqual(JSON.parse(await readFile(settingsFile, 'utf8')).skillOverrides, { 'grill-with-docs': 'user-invocable-only', 'idea-refine': 'user-invocable-only', implement: 'user-invocable-only' });
});

test('default visible skills pass the dependency check', () => {
  assert.doesNotThrow(() => assertDependenciesTicked(['implement']));
  assert.doesNotThrow(() => assertDependenciesTicked(defaultOnSkills));
});

test('a skill summary is the first sentence of its frontmatter description, unquoted', async () => {
  const { dirs } = await makeHub();
  const skillFile = path.join(dirs.hubSkillsDir, 'planning', 'idea-refine', 'SKILL.md');
  await writeFile(skillFile, '---\nname: idea-refine\ndescription: "Refines raw ideas. Use when an idea is vague."\n---\n# body\n');
  assert.equal(await readSkillSummary(skillFile), 'Refines raw ideas.');
});

test('a skill without a description has an empty summary', async () => {
  const { dirs } = await makeHub();
  assert.equal(await readSkillSummary(path.join(dirs.hubSkillsDir, 'building', 'implement', 'SKILL.md')), '');
});
