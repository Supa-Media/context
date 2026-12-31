import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';
import { CONTEXT_LC_IMAGE_LEAF } from './fixtures/staging-context-lc.mjs';
import { stagingNotes } from './fixtures/staging-notes.mjs';
import { stagingSignInCode } from './staging-sign-in-code.mjs';
import { ruleAChecks } from './staging-rule-a.mjs';
import { gatewayNoteReader, gatewaySharer } from "./gateway-read-note.mjs";

const readGatewayNote = gatewayNoteReader("https://mcp-staging.context.lc");
const share = gatewaySharer("https://mcp-staging.context.lc");

const deployment = process.env.STAGING_CONVEX_DEPLOYMENT;
assert.equal(process.env.APP_ENV, 'staging');
assert.ok(deployment && /^[a-z0-9-]+$/.test(deployment));
const url = `https://${deployment}.convex.cloud`;
assert.equal(process.env.EXPO_PUBLIC_CONVEX_URL, url);
assert.equal(process.env.CONVEX_DEPLOY_KEY?.split('|')[0], `prod:${deployment}`);
const reset = process.argv.includes('--reset');
// Only Lumio and the Rule A QA chat (SUPA-209): for a staging whose other fixtures (the pinned workspace) are not ours to touch.
const ruleAOnly = process.argv.includes('--rule-a-only');
assert.ok(!(reset && ruleAOnly), '--rule-a-only never resets');
const ref = name => makeFunctionReference(name);
function prepare(restore = reset, only = ruleAOnly) {
  const result = spawnSync(process.execPath, ['node_modules/convex/bin/main.js', 'run', 'functions/stagingPersonas:prepare', JSON.stringify({ reset: restore, ruleAOnly: only })], {
    encoding: 'utf8', env: { ...process.env, CONVEX_DEPLOYMENT: '' },
  });
  if (result.status !== 0) throw new Error(`Staging preparation failed: ${result.stderr}`);
  return JSON.parse(result.stdout);
}
const { workspaces, ruleAChat } = prepare();
const clients = {};
for (const persona of ['alpha', 'beta', 'gamma', 'delta', 'epsilon']) {
  const client = new ConvexHttpClient(url, { logger: false });
  const email = `${persona}@supa.media`;
  // A fresh code issued for this persona; asking for one by mail would replace it.
  const result = await client.action(ref('auth:signIn'), { provider: 'email', params: { email, code: stagingSignInCode(email) } });
  assert.ok(result.tokens?.token, `${persona}: login failed`);
  client.setAuth(result.tokens.token);
  clients[persona] = client;
  console.log(`Signed in ${persona}.`);
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let noteCount = 0;
/** Where a fixture's row is when the console says it does not exist: booleans and the notes home only (deploy key). */
function describeMiss(slug, workspaceId, path) {
  const run = (name, args) => {
    const result = spawnSync(process.execPath, ['node_modules/convex/bin/main.js', 'run', name, JSON.stringify(args)], { encoding: 'utf8', env: { ...process.env, CONVEX_DEPLOYMENT: '' } });
    try { return JSON.parse(result.stdout); } catch { return null; }
  };
  const home = run('functions/workspaceObjectsRows:notesOf', { workspaceId });
  const rows = run('functions/noteIdsKeyed:notesFor', { workspaceId, paths: [path] });
  console.log(`${slug}/${path}: sharing missed; home ${home?.home ?? '?'}, keyed ${rows?.keyed ?? '?'}, control-plane row ${rows ? rows.notes.some((note) => note.path === path) : '?'}`);
}
for (const { slug, workspaceId, owner } of workspaces) {
  const client = clients[owner];
  await client.mutation(ref('functions/billing:setEntitlements'), { workspaceId, managedStorage: true, fastSearch: false });
  await client.mutation(ref('functions/billing:activateTestPremium'), { workspaceId });
  let ready = false;
  for (let attempt = 0; attempt < 90; attempt++) {
    const binding = await client.query(ref('functions/storage:getStorageBinding'), { workspaceId });
    if (binding?.status === 'connected') { ready = true; break; }
    if (binding?.status === 'error') throw new Error(`${slug}: storage provisioning failed (${binding.errorCode ?? 'unknown'}).`);
    await pause(2000);
  }
  assert.ok(ready, `${slug}: storage did not become ready`);
  // Only new buckets need the ordinary onboarding scaffold.
  let index;
  try { index = await readGatewayNote(client, { workspaceId, path: 'index.md' }); }
  catch (error) { if (error?.data?.code !== "FILE_NOT_FOUND") throw error; }
  // A workspace whose layout was written once but whose index.md is gone (a reset, or a note deleted by hand) refuses a
  // second layout; the fixture loop below writes index.md itself, so that is not a failure.
  let laidOut = false;
  if (!index && slug !== 'context-lc') {
    try { await client.mutation(ref('functions/workspaces:applyStructure'), { workspaceId, template: 'para' }); }
    catch (error) { if (error?.data?.code !== 'STRUCTURE_ALREADY_APPLIED') throw error; laidOut = true; }
  }
  if (!index && slug !== 'context-lc' && !laidOut) {
    for (let attempt = 0; attempt < 60; attempt++) {
      try { index = await readGatewayNote(client, { workspaceId, path: 'index.md' }); break; }
      catch (error) { if (error?.data?.code !== "FILE_NOT_FOUND") throw error; }
      await pause(2000);
    }
    assert.ok(index, `${slug}: scaffold did not complete`);
  }
  for (const [path, text] of Object.entries(stagingNotes[slug])) {
    let existing;
    let written;
    try { existing = await readGatewayNote(client, { workspaceId, path }); }
    catch (error) { if (error?.data?.code !== "FILE_NOT_FOUND") throw error; }
    const exactProductionMirror = slug === 'context-lc';
    if (!existing || reset || (exactProductionMirror && existing.text !== text) || (path === 'index.md' && !existing.text.includes('staging-personas-v1'))) {
      written = await client.action(ref('functions/files:writeNote'), { workspaceId, path, text, ...(existing ? { expectedEtag: existing.etag } : {}) });
      // Names only, never the text: a note written under a renamed built-in folder lands at its new name.
      if (written?.path !== path) console.log(`${slug}/${path}: written as ${written?.path ?? 'nothing'}`);
    }
    // The pinned workspace's readers read it as guests (`lib/pinnedReaders.ts`), so its pages are All Context users
    // (`team` plus every account); Tex's setup under `ai/` stays staff-only `team`, read only through the setup read.
    const forEveryAccount = slug === 'context-lc' && !path.startsWith('ai/');
    const access = ['alpha','delta'].includes(slug) || path.includes('/leadership/') ? { visibility: 'private' } : { visibility: 'team', ...(forEveryAccount ? { accounts: true } : {}) };
    const at = written?.path ?? existing?.path ?? path;
    try { await share.tier(client, { workspaceId, path: at, kind: 'file', ...access }); }
    catch (error) { if (error?.data?.code === 'FILE_NOT_FOUND') describeMiss(slug, workspaceId, at); throw error; }
    const read = await readGatewayNote(client, { workspaceId, path: at });
    if (reset) assert.equal(read.text, text, `${slug}/${path}: readback differs`);
    noteCount++;
  }
  if (slug === 'context-lc') {
    const base64 = readFileSync(new URL('./fixtures/context-lc-use-cases.png.base64', import.meta.url), 'utf8').replace(/\s/g, '');
    const image = Buffer.from(base64, 'base64');
    const bytes = image.buffer.slice(image.byteOffset, image.byteOffset + image.byteLength);
    const stored = await client.action(ref('functions/files:storeNoteImage'), { workspaceId, bytes, contentType: 'image/png' });
    assert.equal(stored.leaf, CONTEXT_LC_IMAGE_LEAF, `${slug}: production image hash differs`);
    await client.action(ref('functions/workspaces:enableWebsite'), { workspaceId });
    const published = await client.action(ref('functions/websites:publish'), { workspaceId });
    assert.equal(published.published, true, `${slug}: website publish failed (${JSON.stringify(published.problems)})`);
    const snapshot = await client.action(ref('functions/websites:siteSnapshot'), { handle: slug });
    assert.ok(snapshot, `${slug}: published website is unavailable`);
    const expectedPages = Object.entries(stagingNotes[slug])
      .filter(([path]) => path.startsWith('website/'))
      .map(([path]) => path.slice('website/'.length))
      .sort();
    assert.deepEqual(snapshot.pages.map(page => page.path).sort(), expectedPages, `${slug}: published pages differ`);
  }
  console.log(`${slug}: storage ready, ${Object.keys(stagingNotes[slug]).length} fixture notes verified.`);
}
if (ruleAOnly) {
  console.log(`Rule A QA chat: groupKey ${ruleAChat.groupKey}, chat ${ruleAChat.chatId}, tex.group-rule-a ${ruleAChat.covered ? 'on' : 'off'} for lumio.`);
  const only = await ruleAChecks(ruleAChat);
  for (const { check, pass, detail } of only.results) console.log(`Rule A ${pass ? 'PASS' : 'FAIL'}: ${check} (${detail})`);
  assert.equal(only.failed, false, 'Rule A checks failed on the staging QA chat');
  for (const client of Object.values(clients)) await client.action(ref('auth:signOut'), {});
  process.exit(0);
}
const expected = {
  alpha: { 'alpha': 'owner', 'context-lc': 'owner', lumio: 'owner', 'maison-solenne': 'editor' },
  beta: { lumio: 'editor', 'maison-solenne': 'member', 'common-ground': 'editor' },
  gamma: { lumio: 'member', 'common-ground': 'member' },
  delta: { 'delta': 'owner', 'maison-solenne': 'owner', 'common-ground': 'owner' },
  epsilon: {},
};
const ws = Object.fromEntries(workspaces.map(w => [w.slug, w.workspaceId]));
for (const [persona, roles] of Object.entries(expected)) {
  const client = clients[persona];
  const actual = (await client.query(ref('functions/workspaces:listMyWorkspaces'), {})).filter(w => !w.pinned);
  assert.deepEqual(Object.fromEntries(actual.map(w => [w.slug, w.role])), roles, `${persona}: workspace access differs; use --reset to restore fixture memberships`);
  for (const { slug, workspaceId } of workspaces) {
    if (slug === 'context-lc') {
      const pinned = (await client.query(ref('functions/workspaces:listMyWorkspaces'), {})).find(w => w.slug === slug);
      assert.equal(pinned?.role, roles[slug] ?? 'member');
      assert.equal(pinned?.pinned, roles[slug] ? undefined : true);
      const read = await readGatewayNote(client, { workspaceId, path: 'index.md' });
      assert.ok(read.text.includes('staging-context-lc-v1'));
    } else if (!roles[slug]) {
      await assert.rejects(readGatewayNote(client, { workspaceId, path: 'index.md' }), error => error?.data?.code === "WORKSPACE_NOT_FOUND");
    } else {
      const read = await readGatewayNote(client, { workspaceId, path: 'index.md' });
      assert.ok(read.text.includes('staging-personas-v1'));
      if (roles[slug] !== 'owner') await assert.rejects(readGatewayNote(client, { workspaceId, path: '2-areas/leadership/private-plan.md' }), error => error?.data?.code === "FILE_NOT_FOUND");
    }
  }
  console.log(`${persona}: exact workspace roles and isolation verified.`);
}
await assert.rejects(clients.gamma.action(ref('functions/files:writeNote'), { workspaceId: ws.lumio, path: '0-inbox/should-not-exist.md', text: 'Must be refused.' }), error => error?.data?.code === "INSUFFICIENT_ROLE" && error.data.actualRole === 'member' && error.data.requiredRole === 'editor');
// Pinned reach is computed without a membership row. Reads work as a member,
// while the write path deliberately hides the workspace instead of revealing
// that an unlisted account has no writable role there.
await assert.rejects(clients.gamma.action(ref('functions/files:writeNote'), { workspaceId: ws['context-lc'], path: 'should-not-exist.md', text: 'Must be refused.' }), error => error?.data?.code === "WORKSPACE_NOT_FOUND");
// Prove that a shared-only editor can save using ordinary permissions.
const editorPath = '1-projects/pulse-launch/roadmap.md';
const editorNote = await readGatewayNote(clients.beta, { workspaceId: ws.lumio, path: editorPath });
await clients.beta.action(ref('functions/files:writeNote'), { workspaceId: ws.lumio, path: editorPath, text: editorNote.text, expectedEtag: editorNote.etag });
const invites = await clients.epsilon.query(ref('functions/invitations:listMyInvitations'), {});
assert.equal(invites.length, 1);
assert.equal(invites[0].slug, 'lumio');
// Exercise acceptance, then restore the initial invitation state for testers.
try {
  await clients.epsilon.mutation(ref('functions/invitations:acceptInvitation'), { token: invites[0].token });
  const joined = await clients.epsilon.query(ref('functions/workspaces:listMyWorkspaces'), {});
  assert.equal(joined.find(w => w.slug === 'lumio')?.role, 'editor');
} finally { prepare(true); }
assert.equal((await clients.epsilon.query(ref('functions/workspaces:listMyWorkspaces'), {})).filter(w => !w.pinned).length, 0);
assert.equal((await clients.epsilon.query(ref('functions/invitations:listMyInvitations'), {})).length, 1);
for (const client of Object.values(clients)) await client.action(ref('auth:signOut'), {});
console.log(`PASS: five logins, six workspaces, ${noteCount} notes, pinned homepage, role boundaries, private notes, editor save and invitation acceptance; Epsilon restored to pending.`);
// Rule A QA chat (SUPA-209): its id, and the four checks on the room staging's control plane computed for it.
console.log(`Rule A QA chat: groupKey ${ruleAChat.groupKey}, chat ${ruleAChat.chatId}, tex.group-rule-a ${ruleAChat.covered ? 'on' : 'off'} for lumio.`);
const ruleA = await ruleAChecks(ruleAChat);
for (const { check, pass, detail } of ruleA.results) console.log(`Rule A ${pass ? 'PASS' : 'FAIL'}: ${check} (${detail})`);
assert.equal(ruleA.failed, false, 'Rule A checks failed on the staging QA chat');
