import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
// A name the sync writes as a GitHub Environment variable is read as
// `vars.NAME || secrets.NAME` until its old secret is deleted
// (scripts/secrets-allowlist.json, `variables`); any other name as a secret.
const allowlist = JSON.parse(read('scripts/secrets-allowlist.json'));
const variableNames = new Set([...(allowlist.variables?.required ?? []), ...(allowlist.variables?.optional ?? [])]);
const source = (name) => (variableNames.has(name) ? `vars.${name} || secrets.${name}` : `secrets.${name}`);
const reads = (workflow, name, rest = '') => workflow.includes(`${name}: \u0024{{ ${source(name)}${rest} }}`);
test('staging gateway has its own origins and presence namespace', () => {
  const config = read('apps/mcp/wrangler.toml').split('[env.staging]')[1];
  assert.ok(config, 'staging environment must exist');
  assert.match(config, /name = "context-mcp-staging"/);
  assert.match(config, /PUBLIC_ORIGIN = "https:\/\/mcp-staging.context.lc"/);
  assert.match(config, /ALLOWED_ORIGINS = "https:\/\/staging\.context\.lc https:\/\/tex-staging\.context\.lc"/);
  // The gateway job queue is gone: a move is rows, and image uploads are HTTP jobs.
  assert.doesNotMatch(config, /queue/);
  // An object bound in another Worker is that Worker's staging copy, never production's (Tex's live objects in
  // context-agent-staging, docs/decisions/texting-assistant/tex-durable-objects.md).
  for (const [, script] of config.split('[env.preview]')[0].matchAll(/script_name = "([^"]+)"/g)) assert.match(script, /-staging$/);
  assert.match(config, /\[\[env.staging.durable_objects.bindings\]\]/);
});
test("staging's note runs go to the Tex bound to staging's gateway, and no other environment names one", () => {
  const toml = read('apps/mcp/wrangler.toml');
  const staging = toml.split('[env.staging]')[1].split('[env.preview]')[0];
  assert.match(staging, /\[\[env\.staging\.services\]\]\nbinding = "NOTE_RUNS"\nservice = "context-agent-fresh"\nentrypoint = "TexRoutines"/);
  assert.equal(toml.match(/binding = "NOTE_RUNS"/g).length, 1);
});
test('staging native builds use staging credentials', () => {
  const workflow = read('.github/workflows/deploy-mobile-native.yml');
  assert.match(workflow, /environment: \$\{\{ inputs.profile \}\}/);
});
test('staging profile sets both the gateway and sharing origin', () => {
  const eas = JSON.parse(read('apps/mobile/eas.json'));
  assert.equal(eas.build.staging.env.EXPO_PUBLIC_MCP_URL, 'https://mcp-staging.context.lc/mcp');
  assert.equal(eas.build.staging.env.EXPO_PUBLIC_SITE_ORIGIN, 'https://staging.context.lc');
});

const { validateStaging, backendKeys } = await import('./staging-env.mjs');
const valid = {
  APP_ENV: 'staging',
  STAGING_CONVEX_DEPLOYMENT: 'example-deployment',
  CONVEX_DEPLOY_KEY: 'prod:example-deployment|fake-test-key',
  EXPO_PUBLIC_CONVEX_URL: 'https://example-deployment.convex.cloud',
  CONTROL_PLANE_URL: 'https://example-deployment.convex.site',
  APP_ORIGIN: 'https://staging.context.lc',
  GATEWAY_SECRET: 'test', STORAGE_SECRET_ENCRYPTION_KEY: 'test',
  JWT_PRIVATE_KEY: 'test', JWKS: 'test', EMAIL_WORKER_SECRET: 'test',
  TRANSCRIBE_WORKER_SECRET: 'test', TRANSCRIBE_WORKER_URL: 'https://transcribe.example.invalid',
};
test('staging refuses production or mismatched secrets before deploying', () => {
  assert.doesNotThrow(() => validateStaging(valid));
  for (const changed of [
    { CONVEX_DEPLOY_KEY: 'prod:your-deployment|fake-test-key' },
    { CONTROL_PLANE_URL: 'https://your-deployment.convex.site' },
    { EXPO_PUBLIC_CONVEX_URL: 'https://your-deployment.convex.cloud' },
    { APP_ORIGIN: 'https://context.lc' },
    { STAGING_CONVEX_DEPLOYMENT: '' },
    { APP_ENV: 'production' },
    { JWT_PRIVATE_KEY: '' },
  ]) assert.throws(() => validateStaging({ ...valid, ...changed }));
});

test('staging sync supplies both backend deployment selectors', () => {
  assert.ok(backendKeys.includes('APP_ENV'));
  assert.ok(backendKeys.includes('STAGING_CONVEX_DEPLOYMENT'));
});

test('staging custom domains require a complete isolated configuration', () => {
  const isolated = { CUSTOM_DOMAINS_ZONE_ID: 'a'.repeat(32), CUSTOM_DOMAINS_TARGET: 'customers.example.net' };
  assert.doesNotThrow(() => validateStaging({ ...valid, ...isolated }));
  for (const changed of [
    { CUSTOM_DOMAINS_ZONE_ID: isolated.CUSTOM_DOMAINS_ZONE_ID },
    { CUSTOM_DOMAINS_TARGET: isolated.CUSTOM_DOMAINS_TARGET },
    { ...isolated, CUSTOM_DOMAINS_ZONE_ID: 'invalid' },
    { ...isolated, CUSTOM_DOMAINS_TARGET: 'https://customers.example.net' },
    { ...isolated, CUSTOM_DOMAINS_TARGET: 'customers.context.lc' },
    { ...isolated, CUSTOM_DOMAINS_TARGET: 'customers.staging.context.lc' },
    { ...isolated, CUSTOM_DOMAINS_TARGET: ' CUSTOMERS.CONTEXT.LC ' },
  ]) assert.throws(() => validateStaging({ ...valid, ...changed }));
});

test('staging deployment syncs its own custom domain identifiers', () => {
  const workflow = read('.github/workflows/deploy-staging.yml');
  for (const name of ['CUSTOM_DOMAINS_ZONE_ID', 'CUSTOM_DOMAINS_TARGET']) {
    assert.ok(backendKeys.includes(name));
    assert.ok(reads(workflow, name), name);
  }
});

test('Twilio credentials sync in both deployments and phone check only in staging', () => {
  const staging = read('.github/workflows/deploy-staging.yml');
  const production = read('.github/workflows/deploy-convex.yml');
  const productionSync = production.split('node scripts/convex-env-sync.mjs')[1]?.split('\n\n')[0];
  assert.ok(productionSync);
  for (const name of ['TWILIO_ACCOUNT_SID', 'TWILIO_API_KEY_SID', 'TWILIO_API_KEY_SECRET', 'TWILIO_VERIFY_SERVICE_SID', 'TWILIO_MESSAGING_SERVICE_SID']) {
    assert.ok(backendKeys.includes(name));
    assert.ok(reads(staging, name), name);
    assert.ok(reads(production, name), name);
    assert.ok(productionSync.includes(name));
  }
  assert.ok(backendKeys.includes('PHONE_CHECK'));
  assert.ok(reads(staging, 'PHONE_CHECK'));
  // On in production since 2026-10-09 (Dev2 chose it with phone sign-in),
  // with the GitHub secret as the switch back off.
  assert.ok(reads(production, 'PHONE_CHECK', " || 'required'"));
  assert.ok(productionSync.includes('PHONE_CHECK'));
  assert.doesNotMatch(staging + production, /TWILIO_AUTH_TOKEN/);
});

test('the pinned homepage seed holds no privacy manifest: access lives on the rows', async () => {
  const { stagingContextLcNotes } = await import('./fixtures/staging-context-lc.mjs');
  assert.equal(stagingContextLcNotes['privacy.md'], undefined);
  // `files:resetPrivacy` is gone with privacy.md; a seed that still called it stopped the run.
  assert.doesNotMatch(read('scripts/staging-personas.mjs'), /resetPrivacy|privacy\.md/);
});

// Tex's own tests (Supa-Media/tex) parse this setup; Context only seeds it, so this checks the note is there and
// names the texting job with the open web on, the two things Tex reads from its front matter.
test('the pinned staging workspace holds a texting setup', async () => {
  const { stagingContextLcNotes } = await import('./fixtures/staging-context-lc.mjs');
  const raw = stagingContextLcNotes['ai/production/texting-assistant.md'];
  assert.equal(typeof raw, 'string', 'staging has no ai/production/texting-assistant.md, so every staging turn runs on built-in words');
  const front = /^---\n([\s\S]*?)\n---\n/.exec(raw)?.[1];
  assert.ok(front, 'the staging texting setup has no front matter');
  assert.match(front, /^job: texting-assistant$/m);
  assert.match(front, /^open_web: yes$/m);
});

test('both deployments know the number people text Tex at', async () => {
  // Staging held it and never passed it on, so "back to Messages" there opened a message to nobody (Dev, 2026-12-21).
  const { backendKeys } = await import('./staging-env.mjs');
  for (const name of ['TEX_LINE_NUMBERS', 'TEX_NUMBER']) assert.ok(backendKeys.includes(name), `the staging sync leaves out ${name}`);
  for (const file of ['deploy-staging.yml', 'deploy-convex.yml']) {
    assert.ok(read(`.github/workflows/${file}`).includes('TEX_NUMBER: \u0024{{ vars.TEX_NUMBER }}'), `${file} does not read TEX_NUMBER`);
  }
});
test('Google push settings sync in both deployments', () => {
  const staging = read('.github/workflows/deploy-staging.yml');
  const production = read('.github/workflows/deploy-convex.yml');
  const productionSync = production.split('node scripts/convex-env-sync.mjs')[1]?.split('\n\n')[0];
  assert.ok(productionSync);
  for (const name of ['GOOGLE_PUSH_TOPIC', 'GOOGLE_PUSH_SERVICE_ACCOUNT', 'GOOGLE_PUSH_AUDIENCE', 'GOOGLE_PUSH']) {
    assert.ok(backendKeys.includes(name));
    assert.ok(reads(staging, name), name);
    assert.ok(reads(production, name), name);
    assert.ok(productionSync.includes(name));
  }
});

test('staging connects Google through the agent client, and never switches AI onto it', () => {
  const workflow = read('.github/workflows/deploy-staging.yml');
  for (const name of ['GOOGLE_AGENT_OAUTH_CLIENT_ID', 'GOOGLE_AGENT_OAUTH_CLIENT_SECRET']) {
    assert.ok(backendKeys.includes(name));
    assert.ok(reads(workflow, name), name);
  }
  assert.ok(!backendKeys.includes('GOOGLE_AGENT_CLIENT_ACTIVE'));
});

test('staging passes the Turnstile pair on, so a public form can take a stranger\'s answer there', () => {
  const workflow = read('.github/workflows/deploy-staging.yml');
  assert.ok(backendKeys.includes('TURNSTILE_SECRET_KEY'));
  assert.ok(reads(workflow, 'TURNSTILE_SECRET_KEY'));
  assert.ok(reads(workflow, 'EXPO_PUBLIC_TURNSTILE_SITE_KEY'));
});

test('the staging seed can seed only Lumio and the Rule A chat, leaving the pinned workspace alone', () => {
  assert.match(read('.github/workflows/seed-staging.yml'), /rule_a_only[\s\S]*staging-personas\.mjs --rule-a-only/);
  assert.match(read('scripts/staging-personas.mjs'), /ruleAOnly: only/);
  assert.match(read('apps/convex/functions/stagingPersonas.ts'), /only: ruleAOnly \? \["lumio"\]/);
});
