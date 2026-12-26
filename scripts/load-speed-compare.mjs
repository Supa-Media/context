/** Compare repeated page measurements against a checked-in baseline. */
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const pages = ['project', 'bot', 'note'];
const devices = ['phone', 'desktop'];
const metrics = ['firstContentMs', 'arrivalGapMs'];

export function compare(baseline, candidate, allowance = 0.1) {
  const errors = [];
  for (const page of pages) {
    for (const device of devices) {
      for (const metric of metrics) {
        const base = baseline?.[page]?.[device]?.[metric];
        const value = candidate?.[page]?.[device]?.[metric];
        if (!Number.isFinite(base) || base < 0 || !Number.isFinite(value) || value < 0) {
          errors.push(`${page}/${device}/${metric}: missing or invalid measurement`);
        } else if (value > base * (1 + allowance)) {
          errors.push(`${page}/${device}/${metric}: ${value}ms exceeds ${base * (1 + allowance)}ms`);
        }
      }
    }
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [baselineFile, candidateFile] = process.argv.slice(2);
  if (!baselineFile || !candidateFile) {
    console.error('Usage: node scripts/load-speed-compare.mjs baseline.json candidate.json');
    process.exitCode = 2;
  } else {
    try {
      const baseline = JSON.parse(await readFile(baselineFile, 'utf8'));
      const candidate = JSON.parse(await readFile(candidateFile, 'utf8'));
      const errors = compare(baseline, candidate);
      if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
      else console.log('Load speed comparison passed');
    } catch (error) { console.error(error.message); process.exitCode = 2; }
  }
}
