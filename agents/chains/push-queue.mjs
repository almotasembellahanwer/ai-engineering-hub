import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { report, runGate } from './gate.mjs';

const run = promisify(execFile);
const branch = 'bug-runs';

async function git(cwd, ...args) {
  const { stdout } = await run('git', args, { cwd });
  return stdout.trim();
}

async function commitQueue(runsDir) {
  const { at } = JSON.parse(await readFile(path.join(runsDir, 'queue.json'), 'utf8'));
  await git(runsDir, 'add', 'queue.json');
  await git(runsDir, 'commit', '--quiet', '-m', `queue: ${at.slice(0, 16).replace('T', ' ')}`);
}

export async function pushQueue(runsDir, { decide = () => runGate(runsDir) } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    await commitQueue(runsDir);
    try {
      await git(runsDir, 'push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`);
      return { pushed: true };
    } catch (error) {
      if (attempt === 2) throw error;
      await git(runsDir, 'fetch', '--quiet', 'origin', branch);
      if (await git(runsDir, 'rev-parse', 'FETCH_HEAD') === await git(runsDir, 'rev-parse', 'HEAD^')) throw error;
      await git(runsDir, 'reset', '--quiet', '--hard', 'FETCH_HEAD');
      const result = await decide();
      if (result.log) report(result);
      if (!result.fire) return { pushed: false };
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { pushed } = await pushQueue(process.argv[2] ?? 'runs');
  if (process.env.GITHUB_OUTPUT) await writeFile(process.env.GITHUB_OUTPUT, `pushed=${pushed}\n`, { flag: 'a' });
}
