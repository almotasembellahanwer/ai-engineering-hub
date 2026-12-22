import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const agentsDir = path.resolve(fileURLToPath(new URL('../../agents', import.meta.url)));
const flowStart = /^[[{&*!@`%]/;

async function agentFiles() {
  const files = [];
  for (const category of await readdir(path.join(agentsDir, 'skills'), { withFileTypes: true })) {
    if (!category.isDirectory() || category.name === 'synced') continue;
    for (const skill of await readdir(path.join(agentsDir, 'skills', category.name), { withFileTypes: true })) {
      if (skill.isDirectory()) files.push(path.join(agentsDir, 'skills', category.name, skill.name, 'SKILL.md'));
    }
  }
  for (const agent of await readdir(path.join(agentsDir, 'subagents'), { withFileTypes: true })) {
    if (agent.isDirectory()) files.push(path.join(agentsDir, 'subagents', agent.name, `${agent.name}.md`));
  }
  return files;
}

function frontmatterProblems(text) {
  const block = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1];
  if (block === undefined) return ['no frontmatter'];
  const problems = [];
  const keys = new Set();
  for (const line of block.split(/\r?\n/)) {
    const entry = line.match(/^([A-Za-z][\w-]*):(?:\s+(.*))?$/);
    if (!entry) continue;
    keys.add(entry[1]);
    const value = (entry[2] ?? '').trim();
    if (/^["']/.test(value) || /^[|>]/.test(value) || value === '') continue;
    if (flowStart.test(value) && !/^\[[^\]]*\]$/.test(value) && !/^\{[^}]*\}$/.test(value)) problems.push(`${entry[1]}: unquoted value starts with "${value[0]}"`);
    if (/:\s/.test(value) || /\s#/.test(value)) problems.push(`${entry[1]}: unquoted value contains ": " or " #"`);
  }
  for (const required of ['name', 'description']) {
    if (!keys.has(required)) problems.push(`missing ${required}`);
  }
  return problems;
}

test('a flow value followed by more text is reported', () => {
  assert.deepEqual(frontmatterProblems('---\nname: a\ndescription: b\nargument-hint: [area] [stack]\n---\n'), ['argument-hint: unquoted value starts with "["']);
  assert.deepEqual(frontmatterProblems('---\nname: a\ndescription: "b: c"\nargument-hint: "[area] [stack]"\n---\n'), []);
});

test('every hub skill and subagent has valid frontmatter with a name and description', async () => {
  const failures = [];
  for (const file of await agentFiles()) {
    let text;
    try {
      text = await readFile(file, 'utf8');
    } catch {
      failures.push(`${path.relative(agentsDir, file)}: missing file`);
      continue;
    }
    for (const problem of frontmatterProblems(text)) failures.push(`${path.relative(agentsDir, file)}: ${problem}`);
  }
  assert.deepEqual(failures, []);
});
