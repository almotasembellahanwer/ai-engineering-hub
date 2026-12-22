import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { parseRegistry, renderRegistry, saveSystem, deleteSystem, setActiveSystem } from '../lib/registry.mjs';

const registryWithoutSystems = `# Project registry

Pointers only.

## Repos

| Repo | Path | Agent rules | Project skills | Docs / glossary | Task state |
|---|---|---|---|---|---|
| Store (B2B) | \`D:\\Work\\Store\` | \`AGENTS.md\` | \`.claude/skills/\` | \`docs/\` | \`.scratch/<task>/\` |
| Common | \`D:\\Work\\Common\` | – | \`.claude/skills/\` | – | – |
| Blog | \`D:\\Work\\Blog\` | – | – | – | – |

## Bug fixing

| Repo | Tracker |
|---|---|
| Store (B2B) | Azure DevOps |

## Repo rules

- Keep this line.
`;

const registryWithSystems = registryWithoutSystems.replace('## Repos', `## Systems

| System | Active | Main repo | Related repos |
|---|---|---|---|
| Store | yes | Store (B2B) | Common |
| Blog | | Blog | |

## Repos`);

test('parses repo rows with name, path and the other cells', () => {
  const { repos } = parseRegistry(registryWithoutSystems);
  assert.equal(repos.length, 3);
  assert.deepEqual(repos[1], {
    name: 'Common',
    path: 'D:\\Work\\Common',
    cells: ['Common', '`D:\\Work\\Common`', '–', '`.claude/skills/`', '–', '–'],
  });
});

test('reads no systems when the Systems section is missing', () => {
  assert.deepEqual(parseRegistry(registryWithoutSystems).systems, []);
});

test('parses systems with active flag and related repos', () => {
  const { systems } = parseRegistry(registryWithSystems);
  assert.deepEqual(systems, [
    { name: 'Store', active: true, mainRepo: 'Store (B2B)', relatedRepos: ['Common'] },
    { name: 'Blog', active: false, mainRepo: 'Blog', relatedRepos: [] },
  ]);
});

test('rendering parsed content returns the same text', () => {
  assert.equal(renderRegistry(registryWithSystems, parseRegistry(registryWithSystems)), registryWithSystems);
});

test('rendering adds a Systems section right before Repos when missing', () => {
  const registry = parseRegistry(registryWithoutSystems);
  const withSystem = saveSystem(registry, {
    name: 'Blog',
    mainRepo: { name: 'Blog', path: 'D:\\Work\\Blog' },
    relatedRepos: [],
  });
  const text = renderRegistry(registryWithoutSystems, withSystem);
  assert.ok(text.includes('## Systems\n\n| System | Active | Main repo | Related repos |\n|---|---|---|---|\n| Blog | yes | Blog | |\n\n## Repos'));
});

test('rendering keeps every line outside the two tables', () => {
  const registry = setActiveSystem(parseRegistry(registryWithSystems), 'Blog');
  const text = renderRegistry(registryWithSystems, registry);
  const outsideTables = (source) => source.split('\n').filter((line) => !line.startsWith('| Store') && !line.startsWith('| Blog'));
  assert.deepEqual(outsideTables(text), outsideTables(registryWithSystems));
  assert.ok(text.includes('| Store (B2B) | Azure DevOps |'));
});

test('saving a system reuses an existing repo row matched by path, ignoring case', () => {
  const registry = saveSystem(parseRegistry(registryWithoutSystems), {
    name: 'Store',
    mainRepo: { name: 'Store', path: 'd:\\work\\store' },
    relatedRepos: [{ name: 'Common', path: 'D:\\Work\\Common' }],
  });
  assert.equal(registry.repos.length, 3);
  assert.deepEqual(registry.systems[0], { name: 'Store', active: true, mainRepo: 'Store (B2B)', relatedRepos: ['Common'] });
});

test('saving a system adds a repo row for a new path with placeholder cells', () => {
  const registry = saveSystem(parseRegistry(registryWithSystems), {
    name: 'Store',
    mainRepo: { name: 'Store (B2B)', path: 'D:\\Work\\Store' },
    relatedRepos: [
      { name: 'Common', path: 'D:\\Work\\Common' },
      { name: 'Loyalty', path: 'D:\\Work\\Loyalty' },
    ],
  });
  assert.deepEqual(registry.repos.at(-1), {
    name: 'Loyalty',
    path: 'D:\\Work\\Loyalty',
    cells: ['Loyalty', '`D:\\Work\\Loyalty`', '–', '–', '–', '–'],
  });
  assert.deepEqual(registry.systems[0].relatedRepos, ['Common', 'Loyalty']);
});

test('saving an existing system keeps its active flag and position', () => {
  const registry = saveSystem(parseRegistry(registryWithSystems), {
    name: 'Store',
    mainRepo: { name: 'Store (B2B)', path: 'D:\\Work\\Store' },
    relatedRepos: [],
  });
  assert.equal(registry.systems[0].name, 'Store');
  assert.equal(registry.systems[0].active, true);
  assert.deepEqual(registry.systems[0].relatedRepos, []);
});

test('a new system is inactive when another system is already active', () => {
  const registry = saveSystem(parseRegistry(registryWithSystems), {
    name: 'Common',
    mainRepo: { name: 'Common', path: 'D:\\Work\\Common' },
    relatedRepos: [],
  });
  assert.equal(registry.systems.at(-1).active, false);
});

test('a repo name that clashes with another path gets a numbered name', () => {
  const registry = saveSystem(parseRegistry(registryWithoutSystems), {
    name: 'Other',
    mainRepo: { name: 'Blog', path: 'E:\\Blog' },
    relatedRepos: [],
  });
  assert.equal(registry.repos.at(-1).name, 'Blog (2)');
  assert.equal(registry.systems[0].mainRepo, 'Blog (2)');
});

test('system names must be non-empty and free of table characters', () => {
  const registry = parseRegistry(registryWithoutSystems);
  const mainRepo = { name: 'Blog', path: 'D:\\Work\\Blog' };
  assert.throws(() => saveSystem(registry, { name: '  ', mainRepo, relatedRepos: [] }), /System name/);
  assert.throws(() => saveSystem(registry, { name: 'a|b', mainRepo, relatedRepos: [] }), /System name/);
  assert.throws(() => saveSystem(registry, { name: 'a\nb', mainRepo, relatedRepos: [] }), /System name/);
});

test('deleting a system keeps its repo rows', () => {
  const registry = deleteSystem(parseRegistry(registryWithSystems), 'Blog');
  assert.deepEqual(registry.systems.map((system) => system.name), ['Store']);
  assert.equal(registry.repos.length, 3);
});

test('deleting the active system makes the first remaining system active', () => {
  const registry = deleteSystem(parseRegistry(registryWithSystems), 'Store');
  assert.equal(registry.systems[0].active, true);
});

test('setting the active system leaves exactly one active', () => {
  const registry = setActiveSystem(parseRegistry(registryWithSystems), 'Blog');
  assert.deepEqual(registry.systems.map((system) => system.active), [false, true]);
});

test('setting an unknown active system throws', () => {
  assert.throws(() => setActiveSystem(parseRegistry(registryWithSystems), 'nope'), /Unknown system/);
});

test('the hub registry renders back unchanged', async () => {
  const text = await readFile(new URL('../../projects/registry.md', import.meta.url), 'utf8');
  assert.equal(renderRegistry(text, parseRegistry(text)), text);
});
