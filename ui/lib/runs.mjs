import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { lastStatus } from '../../agents/chains/select-bugs.mjs';
import { runsRef, tryGit } from './schedule.mjs';

const runLimit = 20;
const defaultTaskState = '.scratch/<task>/';
const absentCodes = new Set(['ENOENT', 'ENOTDIR']);
const doneWithLink = /^done: (https?:\/\/\S+)$/;

function parseLine(line) {
  const entry = lastStatus(line);
  if (entry?.skill !== 'main') return entry;
  if (entry.status === 'session') return null;
  const status = entry.status.match(/^session (.+)$/)?.[1];
  return status ? { ...entry, skill: 'main session', status } : entry;
}

function runOf(bug, statusText) {
  const entries = statusText.split(/\r?\n/).map(parseLine).filter(Boolean);
  const last = entries.at(-1);
  if (!last) return null;
  const links = entries.filter((entry) => entry.skill === 'ship-pr').map((entry) => entry.status.match(doneWithLink)?.[1]);
  const result = `${last.skill} ${last.status.replace(doneWithLink, 'done')}`;
  return { bug, result, at: last.at, pr: links.filter(Boolean).at(-1) ?? null, cost: null };
}

function findRepo(repos, name) {
  const wanted = name.toLowerCase();
  const exact = repos.filter((repo) => repo.name.toLowerCase() === wanted);
  const matches = exact.length ? exact : repos.filter((repo) => repo.name.replace(/\s*\([^)]*\)$/, '').toLowerCase() === wanted);
  return matches.length === 1 ? matches[0] : null;
}

function taskStateOf(repo, allRepos) {
  const cell = repo.cells[5] ?? '';
  const quoted = cell.match(/`([^`]*<task>[^`]*)`/);
  const ownerName = quoted ? cell.slice(0, quoted.index).trim() : '';
  const owner = ownerName ? findRepo(allRepos, ownerName) : repo;
  if (!owner) return null;
  const [parent, rest] = (quoted?.[1] ?? defaultTaskState).split('<task>');
  const folder = path.resolve(owner.path, parent);
  return { key: `${folder}|${rest}`, parent: folder, rest };
}

async function readStatus(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (absentCodes.has(error.code)) return '';
    throw error;
  }
}

async function stateRuns({ parent, rest }) {
  try {
    const bugs = (await readdir(parent)).map((entry) => entry.match(/^bug-(\d+)$/)).filter(Boolean);
    const runs = await Promise.all(bugs.map(async ([folder, id]) => runOf(Number(id), await readStatus(path.join(parent, folder, rest, 'STATUS.md')))));
    return runs.filter(Boolean);
  } catch {
    return [];
  }
}

export async function cloudRuns(hubDir) {
  if (!hubDir) return [];
  const listing = await tryGit(hubDir, ['ls-tree', '-r', '-z', '--name-only', '--full-tree', runsRef]);
  const files = (listing ?? '').split('\0').map((file) => file.match(/^([^/]+)\/bug-(\d+)\/STATUS\.md$/)).filter(Boolean);
  const texts = await Promise.all(files.map(([file]) => tryGit(hubDir, ['show', `${runsRef}:${file}`])));
  if (texts.includes(null)) return [];
  return files.map(([, folder, id], index) => ({ folder, run: runOf(Number(id), texts[index]) })).filter(({ run }) => run);
}

export async function systemRuns(repos, allRepos, cloud) {
  const states = new Map(repos.map((repo) => taskStateOf(repo, allRepos)).filter(Boolean).map((state) => [state.key, state]));
  const local = await Promise.all([...states.values()].map(async (state) => (await stateRuns(state)).map((run) => [`${state.key}|${run.bug}`, run])));
  const newest = new Map(local.flat());
  for (const { folder, run } of cloud) {
    const repo = findRepo(allRepos, folder);
    const key = repo && taskStateOf(repo, allRepos)?.key;
    if (!states.has(key)) continue;
    const id = `${key}|${run.bug}`;
    if (!newest.has(id) || run.at > newest.get(id).at) newest.set(id, run);
  }
  return [...newest.values()].sort((first, second) => second.at.localeCompare(first.at)).slice(0, runLimit);
}
