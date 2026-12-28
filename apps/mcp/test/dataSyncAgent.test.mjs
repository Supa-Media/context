/**
 * The `data_sync` agent tool (`src/tools/dataSync.js`) end to end through the gateway's `/mcp` path: an AI client
 * arms or reads a "Fetch from a URL" source as the person it acts for, and every refusal is checked to leave the
 * sync object alone. The steps it shares with the app's route are in `src/data/sync/arm.js`; the route's own suites
 * (`dataSyncObject.test.mjs` and the rest) prove the route did not change.
 *
 * Sabotage record (temporary local edit, reverted): `mayArm` made to return true for any role. Case 2's direct calls (a member's role with write, an editor's role without it) then fail.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import worker from "../src/index.js";
import { dataObjectName } from "../src/data/sync/object.js";
import { DATA_SYNC_ACTION } from "../src/data/sync/run.js";
import { ARM_REFUSED } from "../src/data/sync/arm.js";
import { toolDataSync } from "../src/tools/dataSync.js";
import { createWorkerCtx } from "./workerCtx.mjs";
import { skip, ABOUT, workspace, world, roleOf, sheetOf, audits, readOnlyGrantOf, countDataReaches } from "./dataSyncWorld.mjs";

const NOT_HERE = "That source isn't here.";
const ONLY_URL = "Only a Fetch from a URL source or the bots' server can be started from here; Context usage and agent mail sources are started on their page in the Context app.";
const PUBLIC_ONLY = "The address must be https on a public name, with no port, login or IP address.";

/** One `manage` call, as an AI client makes it, through the worker. Returns the MCP result. */
async function callManage(w, token, args, extra = {}) {
  const response = await worker.fetch(
    new Request("https://gateway.test/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "manage", arguments: { action: "data_sync", args, ...extra } } }),
    }),
    w.env,
    createWorkerCtx(),
  );
  const text = await response.text();
  const line = text.split("\n").find((entry) => entry.startsWith("data:"));
  const message = JSON.parse(line ? line.slice("data:".length) : text);
  assert.ok(message.result, JSON.stringify(message));
  return message.result;
}

const armAs = (w, token, about = "data/status/about.md", extra) => callManage(w, token, { op: "arm", about }, extra);
const statusAs = (w, token, about = ["data/status/about.md"], extra) => callManage(w, token, { op: "status", about }, extra);
/** The words an answer says, without the `outcome:` line a write's answer carries (`mcp/outcome.js`). */
const wordsOf = (result) => result.content.map((part) => part.text).join("\n").split("\n\noutcome:")[0];

test("an editor arms a url source through the AI client, as the person: the sheet fills and the run is theirs", { skip }, async () => {
  const w = await world();
  await roleOf(w, w.alice, "editor");
  const reached = countDataReaches(w);
  const armed = await armAs(w, w.alice.aiToken);
  assert.notEqual(armed.isError, true, wordsOf(armed));
  assert.match(wordsOf(armed), /^Started syncing data\/status\/about\.md hourly\./);
  assert.match(wordsOf(armed), /Last run: ok, 2 rows\./);
  assert.deepEqual(armed.structuredContent, { about: "data/status/about.md", armed: true, last: { at: w.clock.now, outcome: "ok", rows: 2 } });
  // The sheet the sync wrote holds the source's rows.
  assert.match(await sheetOf(w.alice), /INC-1/);
  // The audit names the person the run was for, never the client that asked.
  const [entry] = audits(w.alice);
  assert.equal(entry.action, DATA_SYNC_ACTION);
  assert.equal(entry.actor_user_id, "uAlice");
  assert.notEqual(entry.actor_user_id, "claude");
  assert.ok(reached.includes(dataObjectName("pAlice")), "the arm reached the sync object");
  // Reading its status now answers with the sync line.
  const asked = await statusAs(w, w.alice.aiToken);
  assert.notEqual(asked.isError, true, wordsOf(asked));
  assert.match(wordsOf(asked), /^data\/status\/about\.md: Last synced: 2026-11-25 12:30 UTC/);
  assert.equal(asked.structuredContent.sources[0].armed, true);
});

test("a member and a read-only grant cannot arm, and nothing reaches the object", { skip }, async () => {
  // Through /mcp the gateway's write gate answers first: a member's session in the workspace, and a grant that may
  // only read, hold no write there, so the call never reaches the tool.
  const READ_ONLY = "permission denied: this connection holds a read-only grant. Reconnect the client with write access from the Context dashboard.";
  const w = await world();
  await roleOf(w, w.alice, "member");
  const reached = countDataReaches(w);
  const refused = await armAs(w, w.alice.aiToken);
  assert.equal(refused.isError, true, wordsOf(refused));
  assert.equal(wordsOf(refused), READ_ONLY, "member");
  assert.deepEqual(reached, [], "member: nothing reached the sync object");
  assert.equal(w.data.objects.size, 0, "member: no sync object was asked");
  assert.equal(w.net.calls.length, 0, "member: nothing was fetched");
  assert.equal(await sheetOf(w.alice), "", "member: no sheet was written");
  const read = await world();
  const readReached = countDataReaches(read);
  const token = await readOnlyGrantOf(read, read.alice);
  const refusedRead = await armAs(read, token);
  assert.equal(refusedRead.isError, true, wordsOf(refusedRead));
  assert.equal(wordsOf(refusedRead), READ_ONLY, "read-only");
  assert.deepEqual(readReached, []);
  assert.equal(read.data.objects.size, 0);
  assert.equal(read.net.calls.length, 0);
  // The tool's own check stands behind the gate: a session that somehow carries write with a member's role, or an
  // editor's role without write, is refused with the route's words before anything is read.
  const direct = await world();
  const directReached = countDataReaches(direct);
  const store = { env: direct.env, objectReading: null };
  const asMember = { workspaceId: "pAlice", actorUserId: "uAlice", actorClientId: "claude", role: "member", scopes: ["context:read", "context:write"] };
  const asReader = { ...asMember, role: "editor", scopes: ["context:read"] };
  for (const session of [asMember, asReader]) {
    const answer = await toolDataSync(store, { op: "arm", about: "data/status/about.md" }, session);
    assert.equal(answer.isError, true);
    assert.equal(wordsOf(answer), ARM_REFUSED, session.role);
  }
  assert.deepEqual(directReached, []);
  assert.equal(direct.data.objects.size, 0);
  assert.equal(direct.net.calls.length, 0);
});

test("an untrusted turn cannot arm, and a trusted editor still can", { skip }, async () => {
  const UNTRUSTED = "This turn read something untrusted, so it can't start a source's sync. Press Sync now on the source's page in the Context app, or ask again in a new turn that hasn't.";
  const w = await world();
  const reached = countDataReaches(w);
  const store = { env: w.env, objectReading: null };
  const editor = { workspaceId: "pAlice", actorUserId: "uAlice", actorClientId: "claude", role: "editor", scopes: ["context:read", "context:write"] };
  const untrusted = { ...editor, egress: { ledger: { untrusted: true } } };
  const refused = await toolDataSync(store, { op: "arm", about: "data/status/about.md" }, untrusted);
  assert.equal(refused.isError, true);
  assert.equal(wordsOf(refused), UNTRUSTED);
  assert.deepEqual(reached, [], "nothing reached the sync object");
  assert.equal(w.data.objects.size, 0, "no sync object was asked");
  assert.equal(w.net.calls.length, 0, "nothing was fetched");
  assert.equal(await sheetOf(w.alice), "", "no sheet was written");
  // Only the boolean on this turn's ledger counts: false, or no ledger at all, is not refused for being untrusted.
  for (const session of [{ ...editor, egress: { ledger: { untrusted: false } } }, editor, { ...editor, egress: {} }]) {
    const answer = await toolDataSync(store, { op: "arm", about: "data/status/about.md" }, session);
    assert.notEqual(wordsOf(answer), UNTRUSTED);
  }
  // And a trusted editor's AI client still arms, as the editor test does.
  const ok = await world();
  await roleOf(ok, ok.alice, "editor");
  const okReached = countDataReaches(ok);
  const armed = await armAs(ok, ok.alice.aiToken);
  assert.notEqual(armed.isError, true, wordsOf(armed));
  assert.match(wordsOf(armed), /^Started syncing data\/status\/about\.md hourly\./);
  assert.ok(okReached.includes(dataObjectName("pAlice")), "the arm reached the sync object");
});

test("another workspace's AI client cannot arm a source in Alice's workspace", { skip }, async () => {
  const w = await world();
  const bob = await workspace(w, { pwid: "pBob", user: "uBob", slug: "bob" });
  const reached = countDataReaches(w);
  const asAlice = await armAs(w, bob.aiToken, "data/status/about.md", { context: "@alice" });
  assert.equal(asAlice.isError, true, wordsOf(asAlice));
  assert.match(wordsOf(asAlice), /no access to that context/);
  assert.deepEqual(reached, [], "nothing reached any sync object");
  assert.equal(w.data.objects.get(dataObjectName("pAlice")), undefined, "Alice's sync object was never created");
  assert.equal(w.net.calls.length, 0, "nothing was fetched");
  assert.equal(await sheetOf(w.alice), "");
});

test("a usage, an agent mail or a metric source is not armed from here, and nothing reaches the object", { skip }, async () => {
  const w = await world();
  await roleOf(w, w.alice, "editor");
  const reached = countDataReaches(w);
  const usage = "---\nsource: usage\nname: Context usage\n---\n\nContext-wide activity.\n";
  const mail = "---\nsource: mail\nname: Agent mail\n---\n\nHow agent mail threads.\n";
  for (const [text, name] of [[usage, "usage"], [mail, "mail"]]) {
    await w.alice.object.store.objects.put(`notes/${w.alice.ids.about}.md`, text);
    const refused = await armAs(w, w.alice.aiToken);
    assert.equal(refused.isError, true, name);
    assert.equal(wordsOf(refused), ONLY_URL, name);
  }
  // A metric is a note in the Data folder's metrics/, which is not a source folder: it is not there, to this tool.
  const metric = await armAs(w, w.alice.aiToken, "data/metrics/x.md");
  assert.equal(metric.isError, true);
  assert.equal(wordsOf(metric), NOT_HERE);
  assert.deepEqual(reached, [], "nothing reached the sync object");
  assert.equal(w.net.calls.length, 0);
});

test("an about.md at a private address is refused before the sync object hears of it", { skip }, async () => {
  const w = await world();
  await roleOf(w, w.alice, "editor");
  await w.alice.object.store.objects.put(`notes/${w.alice.ids.about}.md`, ABOUT("https://10.0.0.7/x.json"));
  const reached = countDataReaches(w);
  const refused = await armAs(w, w.alice.aiToken);
  assert.equal(refused.isError, true, wordsOf(refused));
  assert.equal(wordsOf(refused), PUBLIC_ONLY);
  assert.deepEqual(reached, [], "nothing reached the sync object");
  assert.equal(w.net.calls.length, 0, "nothing was fetched");
  assert.equal(await sheetOf(w.alice), "");
});

test("a group chat's session is refused before anything is read or reaches the object", { skip }, async () => {
  const w = await world();
  const reached = countDataReaches(w);
  const session = { workspaceId: "pAlice", actorUserId: "uAlice", actorClientId: "context_texts_group", role: "owner", scopes: ["context:read", "context:write"] };
  const refused = await toolDataSync({ env: w.env, objectReading: null }, { op: "arm", about: "data/status/about.md" }, session);
  assert.equal(refused.isError, true);
  assert.equal(wordsOf(refused), "A source is started from a person's own chat with Tex, not a group chat: ask them to text Tex directly, or press Sync now on its page in the Context app.");
  assert.deepEqual(reached, []);
  assert.equal(w.data.objects.size, 0);
  assert.equal(w.net.calls.length, 0);
});

test("a source held back from this person answers as not there, and nothing reaches the object", { skip }, async () => {
  const w = await world();
  // An editor at team clearance (the AI grant holds no private scope): the private folder's about.md is not theirs to read.
  await roleOf(w, w.alice, "editor");
  const reached = countDataReaches(w);
  const held = await armAs(w, w.alice.aiToken, "data/private-feed/about.md");
  assert.equal(held.isError, true);
  assert.equal(wordsOf(held), NOT_HERE);
  assert.deepEqual(reached, [], "nothing reached the sync object");
  assert.equal(w.net.calls.length, 0);
  assert.equal(await sheetOf(w.alice, `files/${w.alice.ids.privateSheet}.csv`), "");
});
