#!/usr/bin/env node
/**
 * Signs a preview's personas in and writes their fixture notes. Runs after
 * `functions/seed:preview` has made the rows (the workspaces, the memberships
 * and the Tex chats), as the last step of the preview deploy.
 *
 * The preview is a copy of staging's identity, not of its data. Two things are
 * deliberately not done here:
 * - The `context-lc` workspace, a mirror of the production site, gets its
 *   storage and nothing else: none of its fixture notes and no scaffold. A
 *   preview never reads or writes production content, and its fixture is
 *   that content. Its storage is there because every group chat's home lives
 *   in it (`tex/groups/`, sealed): without a binding, every group chat turn on
 *   a preview fails opening its store (`binding_null`), Lab test chats
 *   included.
 *   The one exception is Tex's own setup, `ai/production/` and `ai/agents/` (staff-only, no person's content):
 *   every Tex turn reads it there through its setup door, and a pin without it ran every preview turn on Tex's
 *   built-in words with `tex_setup_door_missed` (t_t3le, 2026-12-08). Supa-Media/tex's Preview setup workflow
 *   reads it from production as the benchmark runner and hands it over as a file, `TEX_SETUP_FILE`, which is
 *   written here as `team` notes (`writeSetupNotes`). Without the file the pin gets no notes, as before, and
 *   `PREVIEW_SETUP_MISSING=1` goes to `GITHUB_ENV` so the deploy can fetch it.
 * - Managed storage is switched on with `billing:setEntitlements`, and the
 *   test upgrade with `billing:activateTestPremium`, as staging does. Neither
 *   needs a payment or a Stripe key. The second accepts an isolated preview
 *   only once the server change that allows it has landed.
 *
 * Sign-in codes are issued by `functions/signInCodes:issue` through the convex
 * CLI, for the preview deployment named by PREVIEW_DEPLOYMENT. A code is never
 * printed, and neither is the deploy key.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';
import { gatewayLister, gatewayNoteReader, gatewayNoteWriter, gatewaySharer } from '../../../scripts/gateway-read-note.mjs';
import { stagingNotes } from '../../../scripts/fixtures/staging-notes.mjs';

export const PERSONAS = ['alpha', 'beta', 'gamma', 'delta', 'epsilon'];
/** The fixture workspace that mirrors production: a preview gives it storage, never its notes. */
export const SKIPPED_SLUGS = ['context-lc'];
/** What the seed does for a workspace: every one gets storage; only a fixture that is not production's gets notes. */
export function seedPlan(slug) {
  return { storage: true, notes: !SKIPPED_SLUGS.includes(slug) };
}
/** Tex's setup folders in the pin (`apps/convex/functions/lib/texSetupRead.ts` `SETUP_FOLDERS`): the only notes a preview's pin gets. */
export const SETUP_FOLDERS = ['ai/production', 'ai/agents'];
/** The note whose presence says a preview's pin has Tex's setup. */
export const SETUP_MARKER = 'ai/production/texting-assistant.md';
const SETUP_MAX_BYTES = 2 * 1024 * 1024;
const { isNotePath } = createRequire(import.meta.url)('../../shared/src/texShared/fileKinds.cjs');

/** A note path inside Tex's setup folders: plain segments, a `.md` note, never `..`. */
export function isSetupPath(path) {
  if (typeof path !== 'string' || !isNotePath(path) || path.length > 300) return false;
  if (path.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) return false;
  return SETUP_FOLDERS.some((folder) => path.startsWith(`${folder}/`));
}

/**
 * The setup notes in the Preview setup workflow's file (`{ notes: [{ path, text }] }`), or a refusal: a path outside
 * the setup folders, a note that is not text, too much, or no texting-assistant setup.
 */
export function parseSetupFile(raw) {
  const parsed = JSON.parse(raw);
  const notes = Array.isArray(parsed?.notes) ? parsed.notes : null;
  if (!notes) throw new Error('The setup file holds no notes list.');
  let bytes = 0;
  for (const note of notes) {
    if (!isSetupPath(note?.path)) throw new Error('The setup file names a path outside ai/production/ and ai/agents/.');
    if (typeof note.text !== 'string') throw new Error(`The setup file's ${note.path} is not text.`);
    bytes += Buffer.byteLength(note.text);
  }
  if (bytes > SETUP_MAX_BYTES) throw new Error('The setup file is larger than a setup.');
  if (!notes.some((note) => note.path === SETUP_MARKER)) throw new Error(`The setup file has no ${SETUP_MARKER}.`);
  return notes.map(({ path, text }) => ({ path, text }));
}

/**
 * Writes Tex's setup into a preview's pin: each note created, or replaced when its text differs, then made `team`,
 * its visibility in production. Returns how many were written and how many were already the same.
 */
export async function writeSetupNotes(client, { workspaceId, notes }) {
  let written = 0;
  let same = 0;
  for (const { path, text } of notes) {
    let existing;
    try { existing = await client.readNote({ workspaceId, path }); }
    catch (error) { if (error?.data?.code !== 'FILE_NOT_FOUND') throw error; }
    if (existing && existing.text === text) {
      same++;
    } else {
      await client.writeNote({ workspaceId, path, text, ...(existing ? { expectedEtag: existing.etag } : {}) });
      written++;
    }
    await client.setTier({ workspaceId, kind: 'file', path, visibility: 'team' });
  }
  return { written, same };
}

/**
 * Shares the setup folders and every note in them with all Context users (`team` plus the `accounts` grant), as
 * production's pin holds them. In the pinned workspace a plain `team` is still written as members only
 * (`nodesAccess.ts` `positionOf`) on a preview, and a texting persona is no member there, so the door's lookup found no
 * note (#443, 2026-12-09: step "absent"). A preview's accounts are its fictional personas. A folder with no notes
 * yet (ai/agents) is skipped.
 */
export async function setSetupFolders(client, { workspaceId, log = () => {} }) {
  const paths = (await client.notePaths({ workspaceId })).filter((path) => isSetupPath(path));
  for (const path of SETUP_FOLDERS) {
    try {
      await client.setTier({ workspaceId, kind: 'folder', path, visibility: 'team', accounts: true });
      log(`context-lc: ${path}/ is shared with all Context users.`);
    } catch (error) {
      log(`context-lc: ${path}/ left as it is (${error?.data?.code ?? 'refused'}).`);
    }
  }
  for (const path of paths) {
    await client.setTier({ workspaceId, kind: 'file', path, visibility: 'team', accounts: true });
  }
  log(`context-lc: ${paths.length} setup notes shared with all Context users.`);
}

/** Whether the pin already holds Tex's setup. */
export async function hasSetup(client, workspaceId) {
  try {
    await client.readNote({ workspaceId, path: SETUP_MARKER });
    return true;
  } catch (error) {
    if (error?.data?.code === 'FILE_NOT_FOUND') return false;
    throw error;
  }
}

const CLI = fileURLToPath(new URL('../../../node_modules/convex/bin/main.js', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const ref = (name) => makeFunctionReference(name);

/** The preview's identity, checked before anything is signed in. Returns the Convex URL. */
export function previewConfig(env) {
  if (env.APP_ENV !== 'preview') throw new Error('APP_ENV must be preview.');
  const deployment = env.PREVIEW_DEPLOYMENT;
  if (!deployment || !/^[a-z0-9-]+$/.test(deployment)) throw new Error('PREVIEW_DEPLOYMENT must name the preview deployment.');
  const url = `https://${deployment}.convex.cloud`;
  if (env.PREVIEW_CONVEX_URL !== url) throw new Error('PREVIEW_CONVEX_URL must be the preview deployment URL.');
  if (typeof env.CONVEX_DEPLOY_KEY !== 'string' || !env.CONVEX_DEPLOY_KEY.startsWith('preview:')) {
    throw new Error('CONVEX_DEPLOY_KEY must be a preview deploy key.');
  }
  return { deployment, url };
}

export function personaEmail(name) {
  if (!PERSONAS.includes(name)) throw new Error('Only the fixture personas are issued codes.');
  return `${name}@supa.media`;
}

/** The six-digit code the CLI printed, or a refusal. The code itself is never shown. */
export function parseIssuedCode(stdout) {
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error('Issuing a preview code returned something unreadable.');
  }
  if (!/^\d{6}$/.test(parsed?.code ?? '')) throw new Error('Issuing a preview code returned no code.');
  return parsed.code;
}

/**
 * One redacted line naming why the CLI failed, from its stderr alone. Digit runs
 * of four or more and any `preview:` deploy key are replaced, so no code or key
 * fragment can appear. Pure: the caller decides what to do with the line.
 */
export function cliFailureReason(stderr, status, error) {
  const lines = String(stderr ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const pattern = /error|uncaught|refused|not found|unauthorized|forbidden/i;
  const picked = [...lines].reverse().find((line) => pattern.test(line)) ?? lines.at(-1) ?? error?.message ?? `exit ${status ?? 'unknown'}`;
  return picked
    .replace(/\d{4,}/g, '…')
    .replace(/preview:[^\s'"]+/g, 'preview:…')
    .trim()
    .slice(0, 300);
}

/** Runs one internal function on the preview that answers `{ code }`, and returns the code, never echoing it. */
function runCodeIssuer(name, email, { deployment, deployKey, run = spawnSync } = {}) {
  const result = run(process.execPath, [CLI, 'run', '--deployment', deployment, name, JSON.stringify({ email })], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH, HOME: process.env.HOME, CONVEX_DEPLOY_KEY: deployKey, CONVEX_DEPLOYMENT: '', NO_COLOR: '1' },
  });
  // stdout holds the code: it is parsed, never echoed. stderr is shown only as one
  // redacted line so a failure names its cause; stdout is never shown.
  if (result.error || result.status !== 0) {
    throw new Error(`Issuing a preview code failed: ${cliFailureReason(result.stderr, result.status, result.error)}`);
  }
  return parseIssuedCode(result.stdout);
}

/** Issues one fresh code for a persona on the named preview deployment. */
export function issuePersonaCode(email, options = {}) {
  return runCodeIssuer('functions/signInCodes:issue', email, options);
}

/**
 * The digits of the "Check it's you" code a persona's session just asked for on
 * the preview (`functions/emailProof:previewReissue`), for an agent with no mailbox.
 */
export function issueEmailProofCode(email, options = {}) {
  return runCodeIssuer('functions/emailProof:previewReissue', email, options);
}

/**
 * Runs `functions/seed:preview` on the named preview deployment, so the persona
 * accounts, workspaces, memberships and Tex chats exist before any code is issued.
 * The function finds-or-creates everything, so running it again is harmless.
 * Stdout is not printed: it names fixture workspaces and phone numbers.
 */
export function runConvexSeed({ deployment, deployKey, run = spawnSync } = {}) {
  const result = run(process.execPath, [CLI, 'run', '--deployment', deployment, 'functions/seed:preview', '{}'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH, HOME: process.env.HOME, CONVEX_DEPLOY_KEY: deployKey, CONVEX_DEPLOYMENT: '', NO_COLOR: '1' },
  });
  if (result.error || result.status !== 0) {
    throw new Error(`Seeding the preview deployment failed: ${cliFailureReason(result.stderr, result.status, result.error)}`);
  }
}

/**
 * Stores the preview environment's Cloudflare token as the deployment's `MANAGED_R2_API_TOKEN`, through
 * `functions/seed:previewStorageToken`, so the preview's managed buckets are created in its own Workers account.
 * The token travels as an argument, so a failure names only the exit status: stderr and the arguments could carry it.
 * The function then makes the one storage key the preview's workspaces share, and returns what happened to it. A
 * refusal throws, naming the call Cloudflare refused, so the deploy log says which one it was.
 */
export function storeStorageToken({ deployment, deployKey, token, run = spawnSync } = {}) {
  if (typeof token !== 'string' || token.trim() === '') {
    throw new Error('PREVIEW_R2_API_TOKEN is not set: the preview cannot create its storage.');
  }
  const result = run(process.execPath, [CLI, 'run', '--deployment', deployment, 'functions/seed:previewStorageToken', JSON.stringify({ token })], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH, HOME: process.env.HOME, CONVEX_DEPLOY_KEY: deployKey, CONVEX_DEPLOYMENT: '', NO_COLOR: '1' },
  });
  if (result.error || result.status !== 0) {
    throw new Error(`Storing the preview's storage token failed (exit ${result.status ?? 'unknown'}).`);
  }
  const answer = sharedKeyAnswer(result.stdout);
  if (answer.outcome === 'refused') throw new Error(`Cloudflare refused the preview's shared storage key at ${answer.reason}.`);
  return answer.outcome;
}

/**
 * What `previewStorageToken` said about the shared key, read from the CLI's stdout. Only a word from a closed shape,
 * numbers and Cloudflare's own message are kept, the message through `publicRefusal`. A branch cut before the shared key existed answers null: 'one per workspace'.
 */
export function sharedKeyAnswer(stdout) {
  let parsed;
  try { parsed = JSON.parse(stdout); } catch { parsed = null; }
  const word = (value) => (typeof value === 'string' && /^[A-Za-z_-]{1,40}$/.test(value) ? value : 'unknown');
  if (parsed === null || typeof parsed !== 'object') return { outcome: 'one per workspace' };
  const numbers = (Array.isArray(parsed.codes) ? parsed.codes : []).filter(Number.isInteger);
  const status = Number.isInteger(parsed.status) ? `, HTTP ${parsed.status}` : '';
  const codes = numbers.length ? `, codes ${numbers.join(',')}` : '';
  const said = typeof parsed.said === 'string' ? publicRefusal(parsed.said) : '';
  return { outcome: word(parsed.outcome), reason: `${word(parsed.stage)} (${word(parsed.errorCode)}${status}${codes})${said ? `. Cloudflare said: ${said}` : ''}` };
}

const CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4';

/**
 * Asks Cloudflare which of the token's permissions are missing, when a preview's storage is refused. Each
 * GET returns its HTTP status and the numeric error codes in its body, and nothing else: no message text, no
 * ids and no body, so a result can be logged without a secret. A network failure is status 'network'.
 */
export async function probeCloudflare({ token, accountId, fetchImpl = fetch } = {}) {
  const account = encodeURIComponent(accountId ?? '');
  const probes = [
    ['user token verify', '/user/tokens/verify'],
    ['account token verify', `/accounts/${account}/tokens/verify`],
    ['R2 bucket list', `/accounts/${account}/r2/buckets?per_page=1`],
    ['account token permission groups', `/accounts/${account}/tokens/permission_groups`],
    ['user token permission groups', '/user/tokens/permission_groups'],
  ];
  return await Promise.all(probes.map(async ([label, path]) => {
    try {
      const response = await fetchImpl(`${CLOUDFLARE_API}${path}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(20000),
      });
      let codes = [];
      try {
        const body = await response.json();
        if (Array.isArray(body?.errors)) codes = body.errors.map((error) => error?.code).filter(Number.isInteger);
      } catch {
        codes = [];
      }
      return { label, status: response.status, codes };
    } catch {
      return { label, status: 'network', codes: [] };
    }
  }));
}

/**
 * Cloudflare's status, code and message as this public log may show them: one line, with anything quoted, any
 * address, any preview or bucket name and any id or key-like run replaced. Numbers of up to six digits stay (the codes).
 */
export function publicRefusal(text) {
  // Cut first: the branch's code wrote this, and the id pattern is slow on long text.
  return String(text ?? '')
    .slice(0, 1000)
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')
    .replace(/"[^"]*"|(?<!\w)'[^']*'|`[^`]*`|“[^”]*”/g, '…')
    .replace(/https?:\/\/\S+|\S+@\S+/gi, '…')
    .replace(/Context — \S+|\b(?:pr\d+|ctx)-[\w-]+/gi, '…')
    .replace(/[\w+/=.-]*(?:\d{7,}|[0-9a-f]{12,}|[\w+/=-]{20,})[\w+/=.-]*/gi, '…')
    .replace(/::/g, ':')
    .trim()
    .slice(0, 300);
}

/**
 * A recorded storage failure as our own code and, from a preview that records it, what Cloudflare said, ready to
 * print. The branch's code wrote it, so a code that is not one of our plain words is not printed either.
 */
export function readStorageError(recorded) {
  const [, code, said] = /^([A-Z_]{1,40})(?:: ([\s\S]*))?$/.exec(String(recorded ?? '')) ?? [];
  return { code: code ?? 'unknown', said: said ? publicRefusal(said) || null : null };
}

/**
 * The error to throw when a workspace's storage failed. When Cloudflare refused it, the token's permissions are
 * probed first and one line per result is logged. A failed probe is logged and never replaces the error.
 */
export async function storageFailure({ slug, errorCode: recorded, env, log }) {
  const { code: errorCode, said } = readStorageError(recorded);
  if (errorCode === 'CLOUDFLARE_REFUSED') {
    // A branch made before the refusal was recorded says nothing more than our code.
    log(`preview-seed: ${slug}: Cloudflare said: ${said ?? 'not recorded by this branch'}`);
  }
  if (errorCode === 'CLOUDFLARE_REFUSED' && env.PREVIEW_R2_API_TOKEN && env.CLOUDFLARE_ACCOUNT_ID) {
    try {
      const results = await probeCloudflare({ token: env.PREVIEW_R2_API_TOKEN, accountId: env.CLOUDFLARE_ACCOUNT_ID });
      for (const result of results) {
        log(`preview-seed: Cloudflare probe: ${result.label} -> ${result.status}${result.codes.length ? ` codes ${result.codes.join(',')}` : ''}`);
      }
    } catch {
      log('preview-seed: Cloudflare probe failed.');
    }
  }
  return new Error(`${slug}: storage provisioning failed (${errorCode}).`);
}

/** Visibility for a fixture note, the rule staging uses: personal and owner-only notes are private. */
export function visibilityFor(slug, path) {
  return ['alpha', 'delta'].includes(slug) || path.includes('/leadership/') ? 'private' : 'team';
}

/** Which persona writes a workspace's notes: an owner if there is one, else an editor. */
export function writerFor(memberships) {
  const owner = memberships.find((m) => m.role === 'owner');
  const editor = memberships.find((m) => m.role === 'editor');
  return owner ?? editor ?? null;
}

/**
 * Writes one fixture note when it is missing, or when it is the front page and lacks the staging marker.
 * Returns `{ existing, written }`: what was found, and what was written (either may be undefined).
 * A create that answers CONFLICT means the note appeared after the read (a race, or a read that trailed
 * a write). It is read again: the front page is written once more if the marker is still missing, and
 * any other note is taken as found. A CONFLICT on a write that passed an etag is a real conflict, and throws.
 */
export async function writeFixtureNote(client, { workspaceId, path, text }) {
  let existing;
  let written;
  try { existing = await client.readNote({ workspaceId, path }); }
  catch (error) { if (error?.data?.code !== 'FILE_NOT_FOUND') throw error; }
  if (!existing || (path === 'index.md' && !existing.text.includes('staging-personas-v1'))) {
    try {
      written = await client.writeNote({ workspaceId, path, text, ...(existing ? { expectedEtag: existing.etag } : {}) });
    } catch (error) {
      if (error?.data?.code !== 'CONFLICT' || existing) throw error;
      const reread = await client.readNote({ workspaceId, path });
      if (path === 'index.md' && !reread.text.includes('staging-personas-v1')) {
        written = await client.writeNote({ workspaceId, path, text, expectedEtag: reread.etag });
      } else {
        existing = reread;
      }
    }
  }
  return { existing, written };
}

async function signIn(url, deployment, deployKey, name) {
  const client = new ConvexHttpClient(url, { logger: false });
  const email = personaEmail(name);
  const code = issuePersonaCode(email, { deployment, deployKey });
  const result = await client.action(ref('auth:signIn'), { provider: 'email', params: { email, code } });
  if (!result.tokens?.token) throw new Error(`${name}: sign-in failed.`);
  client.setAuth(result.tokens.token);
  // Notes are read, saved, listed and shared as the app does it, through the preview's own gateway.
  const read = gatewayNoteReader(process.env.PREVIEW_MCP_ORIGIN);
  client.readNote = (args) => read(client, args);
  const write = gatewayNoteWriter(process.env.PREVIEW_MCP_ORIGIN);
  client.writeNote = (args) => write(client, args);
  const list = gatewayLister(process.env.PREVIEW_MCP_ORIGIN);
  client.notePaths = (args) => list.paths(client, args);
  const share = gatewaySharer(process.env.PREVIEW_MCP_ORIGIN);
  client.setTier = (args) => share.tier(client, args);
  return client;
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function seedPreview(env = process.env, { log = console.log } = {}) {
  const { deployment, url } = previewConfig(env);
  const deployKey = env.CONVEX_DEPLOY_KEY;
  // `convex deploy --preview-run` runs only when the preview deployment is new; the seed is idempotent, so it runs on every deploy to make sure the persona accounts exist.
  runConvexSeed({ deployment, deployKey });
  log('preview-seed: Convex fixtures seeded.');
  const sharedKey = storeStorageToken({ deployment, deployKey, token: env.PREVIEW_R2_API_TOKEN });
  log(`preview-seed: storage token stored. Shared storage key: ${sharedKey}.`);
  const clients = {};
  for (const name of PERSONAS) {
    clients[name] = await signIn(url, deployment, deployKey, name);
    log(`Signed in ${name}.`);
  }

  // Every workspace the personas can reach, with who may write to it.
  const bySlug = new Map();
  for (const [name, client] of Object.entries(clients)) {
    for (const workspace of await client.query(ref('functions/workspaces:listMyWorkspaces'), {})) {
      if (workspace.pinned) continue;
      const entry = bySlug.get(workspace.slug) ?? { workspaceId: workspace.workspaceId, memberships: [] };
      entry.memberships.push({ persona: name, role: workspace.role });
      bySlug.set(workspace.slug, entry);
    }
  }

  let noteCount = 0;
  // With Tex's setup file the deploy has already seeded everything else: only the pin is visited, so the second pass
  // fits the deploy job's 15 minutes (the full second pass was cut off there on #443, 2026-12-09).
  const setupOnly = Boolean(env.TEX_SETUP_FILE);
  for (const [slug, entry] of bySlug) {
    if (setupOnly && seedPlan(slug).notes) continue;
    const fixture = stagingNotes[slug];
    const writer = writerFor(entry.memberships);
    if (!writer) {
      log(`${slug}: no member may write, skipped.`);
      continue;
    }
    const client = clients[writer.persona];
    const { workspaceId } = entry;
    const owner = writer.role === 'owner';
    if (owner) {
      await client.mutation(ref('functions/billing:setEntitlements'), { workspaceId, managedStorage: true, fastSearch: false });
      // Staging's test upgrade, as staging calls it. The server accepts it on an isolated preview as well.
      await client.mutation(ref('functions/billing:activateTestPremium'), { workspaceId });
      // A plan that failed on an earlier deploy stays `failed`, and activating an active plan does not schedule
      // provisioning again, so ask once here unless a run is already going or has finished.
      const binding = await client.query(ref('functions/storage:getStorageBinding'), { workspaceId });
      const status = await client.query(ref('functions/billing:status'), { workspaceId });
      if (binding?.status !== 'connected' && status.managedProvisioning !== 'running' && status.managedProvisioning !== 'ready') {
        await client.mutation(ref('functions/managedProvisioning:retryManagedProvisioning'), { workspaceId });
      }
    }
    let ready = false;
    for (let attempt = 0; attempt < 90; attempt++) {
      const binding = await client.query(ref('functions/storage:getStorageBinding'), { workspaceId });
      if (binding?.status === 'connected') { ready = true; break; }
      if (binding?.status === 'error') throw await storageFailure({ slug, errorCode: binding.errorCode, env, log });
      // Bound but never checked after 30 seconds: an earlier deploy's check was cut short (pr3940, 2026-11-21: a 503
      // mid-seed left delta's binding "unverified" with its plan "ready", and nothing checks it again). Ask once.
      if (owner && attempt === 15 && binding?.status === 'unverified') {
        log(`${slug}: storage still unverified, checking it again.`);
        await client.mutation(ref('functions/storage:reverifyStorage'), { workspaceId }).catch((error) => log(`${slug}: recheck refused: ${String(error?.message ?? error).slice(0, 160)}`));
      }
      if (owner) {
        const status = await client.query(ref('functions/billing:status'), { workspaceId });
        if (status.managedProvisioning === 'failed') {
          throw await storageFailure({ slug, errorCode: status.managedProvisioningError, env, log });
        }
      }
      await pause(2000);
    }
    if (!ready) {
      // Say what it was waiting on, so a stuck preview is read from the log rather than guessed at.
      const binding = await client.query(ref('functions/storage:getStorageBinding'), { workspaceId }).catch(() => null);
      const status = owner ? await client.query(ref('functions/billing:status'), { workspaceId }).catch(() => null) : null;
      throw new Error(`${slug}: storage did not become ready (binding ${binding?.status ?? 'none'}, provisioning ${status?.managedProvisioning ?? (owner ? 'unknown' : 'not the owner')}).`);
    }
    // Search by meaning is the owner's switch, off until someone turns it on; production's rollout needs the
    // search database credential a preview does not have. The meaning index lives in the workspace object and
    // needs only the gateway's AI binding, so a preview turns it on for every workspace it seeds.
    if (owner) await client.mutation(ref('functions/meaningSearch:set'), { workspaceId, on: true });

    let index;
    try { index = await client.readNote({ workspaceId, path: 'index.md' }); }
    catch (error) { if (error?.data?.code !== 'FILE_NOT_FOUND') throw error; }
    // The production mirror: storage only, so group chat homes can be made in it. No scaffold, no notes.
    if (!seedPlan(slug).notes) {
      log(`${slug}: storage ready; its notes are production's and are not seeded into a preview.`);
      // Tex's setup alone, from the file the Preview setup workflow made (see the top of this file).
      if (env.TEX_SETUP_FILE) {
        const notes = parseSetupFile(readFileSync(env.TEX_SETUP_FILE, 'utf8'));
        const { written, same } = await writeSetupNotes(client, { workspaceId, notes });
        log(`${slug}: Tex's setup: ${written} notes written, ${same} already current (${notes.length} in ai/production and ai/agents).`);
        await setSetupFolders(client, { workspaceId, log });
      } else if (await hasSetup(client, workspaceId)) {
        log(`${slug}: Tex's setup is there.`);
        await setSetupFolders(client, { workspaceId, log });
      } else {
        log(`${slug}: Tex's setup is missing; the deploy fetches it from Supa-Media/tex.`);
        if (env.GITHUB_ENV) appendFileSync(env.GITHUB_ENV, 'PREVIEW_SETUP_MISSING=1\n');
      }
      continue;
    }
    if (!index && writer.role === 'owner') {
      await client.mutation(ref('functions/workspaces:applyStructure'), { workspaceId, template: 'para' });
    }
    // A workspace with no fixture notes (beta's and gamma's personal ones) still gets its storage above, so the
    // simulator numbers linked to beta and gamma reach a workspace instead of "your notes aren't ready".
    if (!fixture) {
      log(`${slug}: storage ready; no fixture notes.`);
      continue;
    }

    for (const [path, text] of Object.entries(fixture)) {
      const { existing, written } = await writeFixtureNote(client, { workspaceId, path, text });
      // The fixtures name the old PARA folders (`1-projects/`); the tree files a note under the folder the
      // template made (`projects/`) and answers with that path, so the visibility goes to the path it reports.
      const notePath = written?.path ?? existing?.path ?? path;
      try {
        await client.setTier({ workspaceId, kind: 'file', path: notePath, visibility: visibilityFor(slug, path) });
      } catch (error) {
        // Fixture slugs and paths are fake and safe to print; the error's own code says what refused it.
        throw new Error(`${slug}/${path}: setting visibility on ${notePath} failed (${error?.data?.code ?? 'unknown'}).`);
      }
      noteCount++;
    }
    log(`${slug}: storage ready, ${Object.keys(fixture).length} fixture notes written.`);
  }

  if (setupOnly) {
    for (const client of Object.values(clients)) await client.action(ref('auth:signOut'), {});
    log("PASS: Tex's setup written to the pin.");
    return { notes: 0 };
  }

  // One read proves the seed landed: alpha's own front page.
  const alpha = bySlug.get('alpha');
  if (!alpha) throw new Error('alpha has no workspace to read.');
  const front = await clients.alpha.readNote({ workspaceId: alpha.workspaceId, path: 'index.md' });
  if (!front.text.includes('staging-personas-v1')) throw new Error('The seeded front page did not read back.');

  for (const client of Object.values(clients)) await client.action(ref('auth:signOut'), {});
  log(`PASS: ${PERSONAS.length} personas signed in, ${noteCount} fixture notes written, one read confirmed.`);
  return { notes: noteCount };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await seedPreview(process.env);
  } catch (error) {
    console.error(`preview-seed: ${error.message}`);
    process.exitCode = 1;
  }
}
