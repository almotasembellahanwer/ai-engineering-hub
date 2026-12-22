const titles = { question: 'Question', approval: 'Approval needed', failure: 'Failed twice', conflict: 'Conflict' };

function sectionOf(text, number) {
  const parts = text.split(/^(?=## )/m);
  const index = parts.findIndex((part) => part.startsWith(`## Q-${number} `));
  return { parts, index };
}

export function parseQuestion(text, number) {
  const { parts, index } = sectionOf(text ?? '', number);
  if (index < 0) return null;
  const lines = parts[index].split(/\r?\n/);
  const heading = lines[0].replace(/^## Q-\d+\s*/, '');
  const question = heading.includes(': ') ? heading.slice(heading.indexOf(': ') + 2) : heading;
  const recommended = lines.find((line) => line.startsWith('Recommended:'))?.slice('Recommended:'.length).trim() ?? '';
  const start = lines.findIndex((line) => line.startsWith('Evidence:'));
  const end = lines.findIndex((line) => line.startsWith('Recommended:') || line.startsWith('Answer:'));
  const evidence = start < 0 ? '' : lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim();
  return { question, evidence, recommended };
}

export function writeAnswer(text, number, answer) {
  const { parts, index } = sectionOf(text, number);
  const clean = answer.trim();
  if (index < 0) throw new Error(`Q-${number} is not in QUESTIONS.md`);
  if (!clean) throw new Error('The answer is empty');
  const section = parts[index];
  const match = section.match(/^Answer:.*$/m);
  const trailing = section.match(/\s*$/)[0];
  const body = match ? section.slice(0, match.index) : `${section.trimEnd()}\n`;
  parts[index] = `${body}Answer: ${clean}${trailing.includes('\n') ? trailing : '\n'}`;
  return parts.join('');
}

export function createAskMe({ notifier, now, initial = [], onChange = () => {} }) {
  let items = initial.map((item) => ({ ...item }));
  let counter = Math.max(0, ...items.map((item) => Number(item.id.replace('ask-', '')) || 0));

  const notify = (item) => {
    try {
      Promise.resolve(notifier.notify({ title: `${titles[item.kind]}: ${item.system} ${item.role}`, body: item.text })).catch(() => {});
    } catch {
      return;
    }
  };

  return {
    add(entry) {
      const key = `${entry.kind}:${entry.runId}:${entry.question ?? ''}`;
      if (items.some((item) => item.key === key && item.open)) return null;
      counter += 1;
      const item = { ...entry, id: `ask-${counter}`, key, open: true, at: now().toISOString() };
      items.push(item);
      onChange(items.filter((entry) => entry.open));
      notify(item);
      return item;
    },
    get: (id) => items.find((item) => item.id === id) ?? null,
    close(id) {
      const item = items.find((entry) => entry.id === id);
      if (!item) return;
      item.open = false;
      onChange(items.filter((entry) => entry.open));
    },
    open: () => items.filter((item) => item.open),
  };
}
