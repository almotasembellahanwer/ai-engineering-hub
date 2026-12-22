import { readFile } from 'node:fs/promises';
import { call } from './collect-bugs.mjs';

export const defaultTag = 'ready-for-agent';
const excludedStates = ['Closed', 'Done', 'Removed', 'Resolved'];

const quoted = (value) => `'${value.replaceAll("'", "''")}'`;

export async function readTags(file) {
  try {
    const tags = JSON.parse(await readFile(file, 'utf8'));
    return typeof tags === 'object' && tags !== null && !Array.isArray(tags) ? tags : {};
  } catch {
    return {};
  }
}

export function tagFor(tags, systemName) {
  if (!(systemName in tags)) return defaultTag;
  const tag = tags[systemName];
  return typeof tag === 'string' && tag.trim() ? tag.trim() : null;
}

export async function collectTagged({ org, project, tag, request = call }) {
  const api = `https://dev.azure.com/${org}/${encodeURIComponent(project)}/_apis`;
  const states = excludedStates.map(quoted).join(',');
  const query = `SELECT [System.Id] FROM WorkItems WHERE [System.Tags] CONTAINS ${quoted(tag)} AND [System.WorkItemType] <> 'Bug' AND [System.TeamProject] = ${quoted(project)} AND [System.State] NOT IN (${states}) ORDER BY [System.ChangedDate] ASC`;
  const ids = (await request(`${api}/wit/wiql?api-version=7.1`, { query })).workItems.map((item) => item.id);
  const items = [];
  for (let start = 0; start < ids.length; start += 200) {
    const batch = ids.slice(start, start + 200).join(',');
    const found = await request(`${api}/wit/workitems?ids=${batch}&errorPolicy=omit&api-version=7.1`);
    for (const item of found.value.filter((entry) => entry?.fields['System.TeamProject']?.toLowerCase() === project.toLowerCase())) {
      items.push({ id: item.id, title: item.fields['System.Title'] });
    }
  }
  return items;
}
