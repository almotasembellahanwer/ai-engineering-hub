import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { selectBugs } from './select-bugs.mjs';

const run = promisify(execFile);
const excludedStates = ['Closed', 'Done', 'Removed', 'Resolved'];

function options(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index += 2) values[argv[index].replace(/^--/, '')] = argv[index + 1];
  for (const required of ['org', 'project', 'repo', 'state']) {
    if (!values[required]) throw new Error(`Missing --${required}`);
  }
  return values;
}

export async function call(url, body) {
  const args = ['-s', '-w', '\n%{http_code}', '-H', 'Accept: application/json'];
  if (process.env.ADO_PAT) args.push('-u', `:${process.env.ADO_PAT}`);
  if (body) args.push('-X', 'POST', '-H', 'Content-Type: application/json', '--data-binary', JSON.stringify(body));
  const { stdout } = await run('curl', [...args, url], { maxBuffer: 20 * 1024 * 1024 });
  const split = stdout.lastIndexOf('\n');
  const status = Number(stdout.slice(split + 1));
  const text = stdout.slice(0, split);
  if (status === 404) return null;
  if (status < 200 || status >= 300) throw new Error(`HTTP ${status} from ${url.split('?')[0]}: ${text.slice(0, 200)}`);
  return JSON.parse(text);
}

async function readOptional(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function assignedBugIds(api, project, request) {
  const states = excludedStates.map((name) => `'${name}'`).join(',');
  const query = `SELECT [System.Id] FROM WorkItems WHERE [System.WorkItemType] = 'Bug' AND [System.AssignedTo] = @Me AND [System.TeamProject] = '${project.replaceAll("'", "''")}' AND [System.State] NOT IN (${states}) ORDER BY [System.ChangedDate] ASC`;
  return (await request(`${api}/wit/wiql?api-version=7.1`, { query })).workItems.map((item) => item.id);
}

export async function collectBugs({ org, project, repo, state, pick = [], request = call }) {
  const api = `https://dev.azure.com/${org}/${encodeURIComponent(project)}/_apis`;
  const ids = pick.length ? pick : await assignedBugIds(api, project, request);
  const bugs = [];
  for (let start = 0; start < ids.length; start += 200) {
    const batch = ids.slice(start, start + 200).join(',');
    const items = await request(`${api}/wit/workitems?ids=${batch}&$expand=relations&errorPolicy=omit&api-version=7.1`);
    for (const item of items.value.filter((entry) => entry?.fields['System.TeamProject']?.toLowerCase() === project.toLowerCase())) {
      const prLinked = (item.relations ?? []).some((relation) => relation.rel === 'ArtifactLink' && relation.attributes?.name === 'Pull Request');
      const branch = await request(`${api}/git/repositories/${encodeURIComponent(repo)}/refs?filter=heads/bug/${item.id}&api-version=7.1`);
      const folder = path.join(state, `bug-${item.id}`);
      bugs.push({
        id: item.id,
        title: item.fields['System.Title'],
        state: item.fields['System.State'],
        prLinked,
        branchExists: (branch?.value ?? []).some((ref) => ref.name === `refs/heads/bug/${item.id}`),
        statusText: await readOptional(path.join(folder, 'STATUS.md')),
        questionsText: await readOptional(path.join(folder, 'QUESTIONS.md')),
      });
    }
  }
  return bugs;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const bugs = await collectBugs(options(process.argv.slice(2)));
  const decisions = selectBugs(bugs);
  console.log(JSON.stringify(decisions.map((decision) => ({ ...decision, title: bugs.find((bug) => bug.id === decision.id).title })), null, 2));
}
