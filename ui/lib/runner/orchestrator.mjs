
export function parseVerdict(text) {
  const lines = (text ?? '').split(/\r?\n/);
  const first = lines.findIndex((line) => line.trim());
  if (first < 0) return { kind: 'ask-me', note: '' };
  const match = lines[first].trim().match(/^(answered|retry|ask-me)\b:?\s*(.*)$/i);
  if (!match) return { kind: 'ask-me', note: '' };
  const kind = match[1].toLowerCase();
  const note = [match[2], ...lines.slice(first + 1)].join('\n').trim();
  if (kind === 'answered' && !note) return { kind: 'ask-me', note: '' };
  return { kind, note };
}

export function orchestratorPrompt({ ask, stateFolder, repoPath, verdictFile, label }) {
  return [
    'Read ~/.ai-hub/agents/subagents/orchestrator/orchestrator.md and follow it as your instructions.',
    `kind=${ask.kind}`,
    `Subject: ${label}.`,
    `Repo: ${repoPath}.`,
    `Task state: \`${stateFolder}\`.`,
    ask.kind === 'question' ? `Question number: Q-${ask.question} in QUESTIONS.md.` : '',
    ask.kind === 'conflict' ? `Conflict reported by ${ask.role}: ${ask.conflict}` : '',
    ask.kind === 'failure' ? `Failed step: ${ask.role}.\nOutput tail:\n${ask.output ?? ''}` : '',
    `Verdict file: ${verdictFile}`,
    'Write the verdict file once and stop.',
  ].filter(Boolean).join('\n');
}
