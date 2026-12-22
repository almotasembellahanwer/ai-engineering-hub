import path from 'node:path';

const systemsHeading = '## Systems';
const reposHeading = '## Repos';
const systemsTableHeader = ['| System | Active | Main repo | Related repos |', '|---|---|---|---|'];
const placeholder = '–';
const forbiddenNameCharacters = /[|,\r\n]/;

function splitRow(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
}

function renderRow(cells) {
  return `|${cells.map((cell) => (cell ? ` ${cell} ` : ' ')).join('|')}|`;
}

function findTable(lines, heading) {
  const headingIndex = lines.findIndex((line) => line.trim() === heading);
  if (headingIndex === -1) return null;
  let headerIndex = headingIndex + 1;
  while (headerIndex < lines.length && !lines[headerIndex].startsWith('|')) {
    if (lines[headerIndex].startsWith('#')) return null;
    headerIndex += 1;
  }
  let end = headerIndex;
  while (end < lines.length && lines[end].startsWith('|')) end += 1;
  return { headingIndex, firstRow: headerIndex + 2, end };
}

function tableRows(lines, table) {
  return table ? lines.slice(table.firstRow, table.end).map(splitRow) : [];
}

function unwrapCode(cell) {
  return cell.replace(/^`(.*)`$/, '$1');
}

function normalizePath(repoPath) {
  return path.win32.normalize(repoPath).replace(/\\+$/, '').toLowerCase();
}

function toRepo(cells) {
  return { name: cells[0], path: unwrapCode(cells[1] ?? ''), cells };
}

function toSystem(cells) {
  return {
    name: cells[0],
    active: (cells[1] ?? '').toLowerCase() === 'yes',
    mainRepo: cells[2] ?? '',
    relatedRepos: cells[3] ? cells[3].split(',').map((name) => name.trim()).filter(Boolean) : [],
  };
}

function systemCells(system) {
  return [system.name, system.active ? 'yes' : '', system.mainRepo, system.relatedRepos.join(', ')];
}

export function parseRegistry(text) {
  const lines = text.split('\n');
  return {
    systems: tableRows(lines, findTable(lines, systemsHeading)).map(toSystem),
    repos: tableRows(lines, findTable(lines, reposHeading)).map(toRepo),
  };
}

export function renderRegistry(text, { systems, repos }) {
  const lines = text.split('\n');
  const reposTable = findTable(lines, reposHeading);
  const systemsTable = findTable(lines, systemsHeading);
  const replacements = [{ table: reposTable, rows: repos.map((repo) => renderRow(repo.cells)) }];
  if (systemsTable) replacements.push({ table: systemsTable, rows: systems.map((system) => renderRow(systemCells(system))) });
  replacements.sort((a, b) => b.table.firstRow - a.table.firstRow);
  for (const { table, rows } of replacements) lines.splice(table.firstRow, table.end - table.firstRow, ...rows);
  if (!systemsTable && systems.length > 0) {
    const section = [systemsHeading, '', ...systemsTableHeader, ...systems.map((system) => renderRow(systemCells(system))), ''];
    lines.splice(reposTable.headingIndex, 0, ...section);
  }
  return lines.join('\n');
}

function assertValidName(kind, name) {
  if (!name || forbiddenNameCharacters.test(name)) throw new Error(`${kind} name must be non-empty and contain no "|", "," or line break: "${name}"`);
}

function uniqueRepoName(repos, wanted) {
  const taken = new Set(repos.map((repo) => repo.name.toLowerCase()));
  if (!taken.has(wanted.toLowerCase())) return wanted;
  let suffix = 2;
  while (taken.has(`${wanted} (${suffix})`.toLowerCase())) suffix += 1;
  return `${wanted} (${suffix})`;
}

function resolveRepoName(repos, entry) {
  const existing = repos.find((repo) => normalizePath(repo.path) === normalizePath(entry.path));
  if (existing) return existing.name;
  const name = uniqueRepoName(repos, (entry.name ?? '').trim() || path.win32.basename(entry.path));
  assertValidName('Repo', name);
  repos.push(toRepo([name, `\`${entry.path}\``, placeholder, placeholder, placeholder, placeholder]));
  return name;
}

export function saveSystem(registry, { name, mainRepo, relatedRepos }) {
  const systemName = (name ?? '').trim();
  assertValidName('System', systemName);
  const repos = [...registry.repos];
  const mainRepoName = resolveRepoName(repos, mainRepo);
  const relatedNames = [...new Set(relatedRepos.map((entry) => resolveRepoName(repos, entry)))].filter((repoName) => repoName !== mainRepoName);
  const existingIndex = registry.systems.findIndex((system) => system.name === systemName);
  const active = existingIndex === -1 ? !registry.systems.some((system) => system.active) : registry.systems[existingIndex].active;
  const system = { name: systemName, active, mainRepo: mainRepoName, relatedRepos: relatedNames };
  const systems = existingIndex === -1
    ? [...registry.systems, system]
    : registry.systems.map((current, index) => (index === existingIndex ? system : current));
  return { systems, repos };
}

export function deleteSystem(registry, name) {
  const systems = registry.systems.filter((system) => system.name !== name);
  if (systems.length > 0 && !systems.some((system) => system.active)) systems[0] = { ...systems[0], active: true };
  return { systems, repos: registry.repos };
}

export function setActiveSystem(registry, name) {
  if (!registry.systems.some((system) => system.name === name)) throw new Error(`Unknown system: "${name}"`);
  return { systems: registry.systems.map((system) => ({ ...system, active: system.name === name })), repos: registry.repos };
}
