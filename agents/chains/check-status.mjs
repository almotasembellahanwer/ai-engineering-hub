import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const linePattern = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}) (\S+) (.+)$/;
const requiredBeforeShip = {
  'diagnose-bug': ['done'],
  'red-green-test': ['done', 'skipped'],
  'fix-bug': ['done'],
  'review-change': ['done'],
};

export function statusProblems(statusText) {
  const problems = [];
  const latest = {};
  let previousAt = null;
  const lines = (statusText ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  lines.forEach((line, index) => {
    const match = line.match(linePattern);
    if (!match) {
      problems.push(`line ${index + 1} is not "<yyyy-MM-dd HH:mm> <skill> <status>": ${line}`);
      return;
    }
    const [, at, skill, status] = match;
    if (previousAt && at < previousAt) problems.push(`line ${index + 1} is earlier than the line before it: ${at} < ${previousAt}`);
    previousAt = at;
    latest[skill] = status;
  });
  for (const [skill, allowed] of Object.entries(requiredBeforeShip)) {
    const status = latest[skill];
    if (!status) problems.push(`no ${skill} line`);
    else if (!allowed.some((word) => status === word || status.startsWith(`${word}:`))) problems.push(`${skill} last status is "${status}", needs ${allowed.join(' or ')}`);
  }
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  if (!file) throw new Error('Usage: node check-status.mjs <state>/STATUS.md');
  let text = null;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const problems = text === null ? [`missing ${file}`] : statusProblems(text);
  for (const problem of problems) console.log(problem);
  process.exitCode = problems.length ? 1 : 0;
}
