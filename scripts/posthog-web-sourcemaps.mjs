import { execFileSync } from 'node:child_process';
import { readdirSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function mapsIn(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? mapsIn(path) : entry.isFile() && entry.name.endsWith('.map') ? [path] : [];
  });
}

// Upload before the router artifact is made, and never publish source maps as assets.
export function uploadWebSourceMaps({ dist, cli, host, release, env, run = execFileSync }) {
  const maps = mapsIn(dist);
  if (!maps.length) throw new Error('Web export contains no source maps');
  const releaseArgs = ['--release-name', 'context-web', '--release-version', release];
  for (const step of ['inject', 'upload']) {
    run(cli, ['--host', host, 'sourcemap', step, '--directory', dist, ...releaseArgs], {
      env, stdio: ['ignore', 'ignore', 'pipe'],
    });
  }
  for (const map of maps) unlinkSync(map);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { POSTHOG_PERSONAL_API_KEY: key, POSTHOG_PROJECT_ID: project, GITHUB_SHA: release, POSTHOG_CLI: cli } = process.env;
    if (!key || !project || !release || !cli) throw new Error('Missing source-map upload configuration');
    const ingest = process.env.EXPO_PUBLIC_POSTHOG_HOST?.trim() || 'https://us.i.posthog.com';
    const host = ingest.replace('://us.i.posthog.com', '://us.posthog.com').replace('://eu.i.posthog.com', '://eu.posthog.com').replace(/\/$/, '');
    uploadWebSourceMaps({ dist: 'apps/mobile/dist', cli, host, release, env: { ...process.env, POSTHOG_CLI_API_KEY: key, POSTHOG_CLI_PROJECT_ID: project, POSTHOG_CLI_TOKEN: key, POSTHOG_CLI_ENV_ID: project } });
    console.log('Web source maps uploaded and removed from the release artifact.');
  } catch {
    // The CLI may include credentials or project URLs in its error output.
    console.error('Web source-map upload failed; PostHog stacks for this build will not be readable.');
    process.exitCode = 1;
  }
}
