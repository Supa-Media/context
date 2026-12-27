import { readFileSync } from 'node:fs';

try {
  const report = JSON.parse(readFileSync(0, 'utf8'));
  const { entries, files, workspaces } = report;
  if (![entries, files, workspaces].every((n) => Number.isSafeInteger(n) && n >= 0)) {
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify({ entries, files, workspaces }));
  }
} catch {
  // Do not print malformed input or parser errors: either may contain private data.
  process.exitCode = 1;
}
