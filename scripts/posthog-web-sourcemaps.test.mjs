import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { uploadWebSourceMaps } from './posthog-web-sourcemaps.mjs';

test('injects and uploads the exported bundle before removing maps from the artifact', () => {
  const dist = mkdtempSync(join(tmpdir(), 'web-maps-'));
  mkdirSync(join(dist, 'nested'));
  writeFileSync(join(dist, 'nested', 'app.js'), 'bundle');
  writeFileSync(join(dist, 'nested', 'app.js.map'), '{}');
  const calls = [];
  uploadWebSourceMaps({ dist, cli: 'cli', host: 'https://us.posthog.com', release: 'abc', env: {}, run: (cli, args) => {
    assert.ok(existsSync(join(dist, 'nested', 'app.js.map')));
    calls.push([cli, args]);
  }});
  assert.deepEqual(calls.map(([, args]) => args[3]), ['inject', 'upload']);
  assert.equal(existsSync(join(dist, 'nested', 'app.js.map')), false);
  assert.equal(readFileSync(join(dist, 'nested', 'app.js'), 'utf8'), 'bundle');
});

test('fails closed when maps are missing or upload fails', () => {
  const dist = mkdtempSync(join(tmpdir(), 'web-maps-'));
  assert.throws(() => uploadWebSourceMaps({ dist, cli: 'cli', host: 'https://us.posthog.com', release: 'abc', env: {}, run() {} }), /no source maps/i);
  const map = join(dist, 'app.js.map');
  writeFileSync(map, '{}');
  assert.throws(() => uploadWebSourceMaps({ dist, cli: 'cli', host: 'https://us.posthog.com', release: 'abc', env: {}, run() { throw new Error('failed'); } }), /failed/);
  assert.equal(existsSync(map), true);
});

test('build-web.yml exports maps unless switched off, uploads before the artifact, and always removes them', () => {
  const workflow = readFileSync('.github/workflows/build-web.yml', 'utf8');
  const shell = (name) => {
    const section = workflow.split(`      - name: ${name}\n`)[1]?.split('\n      - name: ')[0];
    assert.ok(section);
    const script = section.split('        run: |\n')[1];
    assert.ok(script);
    return script.split('\n').filter(line => line.startsWith('          ')).map(line => line.slice(10)).join('\n');
  };
  const dir = mkdtempSync(join(tmpdir(), 'web-workflow-'));
  for (const name of ['npx', 'npm', 'node']) {
    const path = join(dir, name);
    writeFileSync(path, '#!/bin/sh\nprintf "%s\\n" "$0 $* ${POSTHOG_CLI:-}"\n', { mode: 0o755 });
  }
  const run = (script, flag) => execFileSync('bash', ['-c', script], { encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, RUNNER_TEMP: dir, POSTHOG_WEB_SOURCEMAPS: flag } });
  assert.match(run(shell('Export web bundle'), ''), /expo export --platform web --dump-sourcemap/);
  assert.doesNotMatch(run(shell('Export web bundle'), '0'), /--dump-sourcemap/);
  // Unset reaches the shell as an empty string, and must upload like any value but 0.
  for (const flag of ['', '1']) {
    assert.match(run(shell('Upload private PostHog source maps'), flag), /scripts\/posthog-web-sourcemaps\.mjs/);
  }
  const off = run(shell('Upload private PostHog source maps'), '0');
  assert.match(off, /upload is off/);
  assert.doesNotMatch(off, /npm|posthog-web-sourcemaps/);
  assert.ok(workflow.indexOf('Upload private PostHog source maps') < workflow.indexOf('Keep the exact export'));
  // GitHub counts an unset variable as equal to '0', so an `if:` on this switch skips the step when it is unset.
  const upload = workflow.split('      - name: Upload private PostHog source maps\n')[1].split('\n      - name: ')[0];
  assert.doesNotMatch(upload, /^ +if:/m);
  assert.match(upload, /^ +POSTHOG_WEB_SOURCEMAPS: \$\{\{ vars\.POSTHOG_WEB_SOURCEMAPS \}\}$/m);
  // A failed upload never holds the release, and never leaves a map in it.
  const removal = workflow.split('      - name: Remove source maps from the export\n')[1]?.split('\n      - name: ')[0] ?? '';
  assert.doesNotMatch(removal, /\bif:/);
  assert.ok(workflow.indexOf('Upload private PostHog source maps') < workflow.indexOf('Remove source maps from the export'));
  assert.ok(workflow.indexOf('Remove source maps from the export') < workflow.indexOf('Keep the exact export'));
  const site = mkdtempSync(join(tmpdir(), 'web-removal-'));
  mkdirSync(join(site, 'apps/mobile/dist/nested'), { recursive: true });
  writeFileSync(join(site, 'apps/mobile/dist/nested/app.js.map'), '{}');
  writeFileSync(join(site, 'apps/mobile/dist/nested/app.js'), 'bundle');
  execFileSync('bash', ['-c', shell('Remove source maps from the export')], { cwd: site });
  assert.equal(existsSync(join(site, 'apps/mobile/dist/nested/app.js.map')), false);
  assert.equal(existsSync(join(site, 'apps/mobile/dist/nested/app.js')), true);
});
