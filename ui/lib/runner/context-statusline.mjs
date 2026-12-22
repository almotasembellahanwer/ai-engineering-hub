import { writeFileSync } from 'node:fs';

const target = process.argv[2];
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  try {
    const percent = JSON.parse(input)?.context_window?.used_percentage;
    if (target && typeof percent === 'number') writeFileSync(target, JSON.stringify({ context_window: { used_percentage: percent } }));
  } catch {
  }
  process.stdout.write('');
});
