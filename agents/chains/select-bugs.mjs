export const claimMinutes = 90;
export const maxStartsPerTick = 3;

export function lastStatus(statusText) {
  const lines = (statusText ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const last = lines.at(-1);
  if (!last) return null;
  const match = last.match(/^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}) (\S+) (.+)$/);
  return match ? { at: match[1], skill: match[2], status: match[3] } : null;
}

export function isAnswered(questionsText, number) {
  const section = (questionsText ?? '').split(/^## /m).find((block) => block.startsWith(`Q-${number} `));
  const answer = section?.match(/^Answer:(.*)$/m);
  if (!answer) return false;
  const rest = section.slice(section.indexOf(answer[0]) + 'Answer:'.length);
  return rest.trim().length > 0;
}

function minutesSince(at, now) {
  return (now.getTime() - new Date(`${at.replace(' ', 'T')}:00Z`).getTime()) / 60000;
}

export function decide(bug, now, { openPRs = true } = {}) {
  if (bug.prLinked) return { action: 'skip', reason: 'PR linked' };
  const last = lastStatus(bug.statusText);
  if (last) {
    const waiting = last.status.match(/^waiting: Q-(\d+)/);
    if (waiting) {
      return isAnswered(bug.questionsText, waiting[1])
        ? { action: 'resume', reason: `Q-${waiting[1]} answered` }
        : { action: 'skip', reason: `waiting on Q-${waiting[1]}` };
    }
    if (last.status === 'done: no PR') return openPRs ? { action: 'resume', reason: 'ready for a PR' } : { action: 'skip', reason: 'fixed, PRs off' };
    if (last.status.startsWith('failed')) return { action: 'skip', reason: last.status };
    if (last.status.startsWith('skipped') && last.skill === 'diagnose-bug') return { action: 'skip', reason: last.status };
    if (last.status.startsWith('waiting:')) return { action: 'resume', reason: last.status };
    if (last.skill === 'ship-pr' && last.status.startsWith('done')) return { action: 'skip', reason: 'shipped' };
    if (minutesSince(last.at, now) < claimMinutes) return { action: 'skip', reason: 'claimed by a recent run' };
    return { action: 'resume', reason: `stopped after ${last.skill}` };
  }
  if (bug.branchExists) return { action: 'skip', reason: 'bug branch exists with no run state' };
  return { action: 'start', reason: 'new' };
}

export function selectBugs(bugs, now = new Date(), settings = {}) {
  let picked = 0;
  return bugs.map((bug) => {
    const decision = decide(bug, now, settings);
    if (decision.action === 'skip') return { id: bug.id, ...decision };
    if (picked >= maxStartsPerTick) return { id: bug.id, action: 'skip', reason: 'cap reached this tick' };
    picked += 1;
    return { id: bug.id, ...decision };
  });
}
