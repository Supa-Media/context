/**
 * Position memory through the app's own saves (SUPA-235's remaining slice): the live editor (`/collaboration`), the
 * app's whole-note save (`/files/write`) and a sheet's `rows` keep the rules `write` keeps
 * (`tools/notes/positionMemorySave.js`): only whoever acts for the position now writes its records, and a lesson is
 * signed with who wrote it. The people and workspace here are invented.
 *
 * Sabotage, confirmed (applied, run, named case failing, reverted):
 *  1. The check dropped from `collaborationRoute.js` → "the live editor refuses…" fails (the editor's update lands).
 *  2. `signLiveEdit` not called → "a live edit by the owner…" fails (no `written_by:`).
 *  3. The check dropped from `noteWriteRoute.js` → "the app's whole-note save refuses…" fails (handed to the control plane).
 *  4. `signable` dropped from `positionMemoryEdit` → "a sheet in a position's folder…" fails (front matter in the CSV).
 */
import { notesOnObjects } from "./objectHomes.mjs";
import test from "node:test";
import assert from "node:assert/strict";

import worker from "../src/index.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub } from "./controlPlaneStub.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { handleNoteWrite } from "../src/live/noteWriteRoute.js";
import { positionMemoryEdit, POSITION_READ_ONLY, signLiveEdit } from "../src/tools/notes/positionMemorySave.js";

const encoder = new TextEncoder();

function bucket() {
  const objects = new Map();
  let sequence = 0;
  return {
    objects,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    async get(key) {
      const value = objects.get(key);
      if (!value) return null;
      return { etag: value.etag, text: async () => value.text, arrayBuffer: async () => encoder.encode(value.text).buffer };
    },
    async put(key, value, options = {}) {
      const current = objects.get(key);
      if (options.onlyIf?.absent === true && current) return null;
      if (options.onlyIf?.etagMatches && current?.etag !== options.onlyIf.etagMatches) return null;
      const text = typeof value === "string" ? value : new TextDecoder().decode(value);
      const etag = `e${++sequence}`;
      objects.set(key, { etag, text });
      return { etag };
    },
    async delete(key) {
      objects.delete(key);
    },
    async list({ prefix } = {}) {
      return {
        objects: [...objects].filter(([key]) => !prefix || key.startsWith(prefix)).map(([key, value]) => ({ key, size: value.text.length, etag: value.etag })),
        truncated: false,
      };
    },
  };
}

const privacy = "---\nrole: privacy-manifest\nversion: 1\n---\n\n<!-- BEGIN BRAIN PRIVACY RULES -->\n\n```yaml\ndefault_visibility: private\nfolder_defaults:\n  organization: team\n```\n\n<!-- END BRAIN PRIVACY RULES -->\n";
const LESSON = "organization/positions/lead/lessons/rollback.md";

async function callTool(env, token, name, args) {
  const response = await worker.fetch(
    new Request("https://gateway.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
    env,
    { waitUntil() {} },
  );
  const body = await response.json();
  return body.result ?? body.error;
}

const collaborate = (env, token, body) =>
  worker.fetch(
    new Request("https://gateway.test/collaboration", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    env,
    { waitUntil() {}, passThroughOnException() {} },
  );

test("the live editor refuses a position's record to whoever does not act for it, and signs the owner's edits", async () => {
  const notes = bucket();
  const controlPlane = createControlPlaneStub();
  const restore = controlPlane.install();
  const ownerToken = "cat_position_live_owner_00000000000000000";
  const editorToken = "cat_position_live_editor_0000000000000000";
  try {
    controlPlane.addWorkspace("ws_positions", "positions", {
      provider: "r2-binding",
      bindingName: "POSITIONS_BUCKET",
      capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
      status: "active",
    });
    await notes.put("privacy.md", privacy);
    await notes.put(LESSON, "---\ntitle: Rollback\n---\nConfirm the rollback check.\n");
    await controlPlane.addGrant({ accessToken: ownerToken, workspaceId: "ws_positions", role: "owner", scopes: ["context:read", "context:write", "context:private"], clientId: "context_console", userId: "owner-one" });
    await controlPlane.addGrant({ accessToken: editorToken, workspaceId: "ws_positions", role: "editor", scopes: ["context:read", "context:write"], clientId: "context_console", userId: "editor-two" });
    const env = {
      CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN,
      TEX_STORE: texStoreNamespace().namespace,
      GATEWAY_SECRET,
      NATIVE_BINDINGS: "POSITIONS_BUCKET",
      POSITIONS_BUCKET: notes,
      CONTEXT_ORG_CORE: "on",
    };
    controlPlane.serveTreesFrom(env);
    notesOnObjects(controlPlane, env);

    // Reading is unchanged: a position adds no note reach, and an editor who may see the folder reads the lesson.
    const read = await collaborate(env, editorToken, { path: LESSON });
    assert.equal(read.status, 200);
    const snapshot = await read.json();

    // No published chart names `lead`, so only an owner writes there: the editor's update and replacement are refused
    // with the position code, and nothing lands.
    for (const body of [
      { path: LESSON, documentId: snapshot.documentId, update: snapshot.update },
      { path: LESSON, replacement: { expectedEtag: snapshot.etag, text: "---\ntitle: Rollback\n---\nchanged\n" } },
    ]) {
      const refused = await collaborate(env, editorToken, body);
      assert.equal(refused.status, 403);
      const answer = await refused.json();
      assert.equal(answer.code, POSITION_READ_ONLY);
      assert.match(answer.message, /does not act for that position/);
    }
    const after = await (await collaborate(env, ownerToken, { path: LESSON })).json();
    assert.doesNotMatch(after.text, /changed/);

    // The owner's live update lands, and the lesson is signed behind it, as dates are stamped.
    const update = await collaborate(env, ownerToken, { path: LESSON, documentId: after.documentId, update: after.update });
    assert.equal(update.status, 200);
    const signed = await (await collaborate(env, ownerToken, { path: LESSON })).json();
    assert.match(signed.text, /^written_by: "owner-one as owner"$/m);
    assert.match(signed.text, /^position: "lead"$/m);
    assert.match(signed.text, /Confirm the rollback check/);

    // A replacement is signed in its own text.
    const replaced = await collaborate(env, ownerToken, { path: LESSON, replacement: { expectedEtag: signed.etag, text: "---\ntitle: Rollback\n---\nTwo checks now.\n" } });
    assert.equal(replaced.status, 200);
    const body = await replaced.json();
    assert.match(body.text, /^written_by: "owner-one as owner"$/m);
    assert.match(body.text, /Two checks now/);

    // A sheet's rows go through `write`'s save: the editor is refused, and the owner's rows stay a sheet, unsigned.
    const SHEET = "organization/positions/lead/handovers/log.csv";
    await notes.put(SHEET, "id:text\na\n");
    const refusedRows = await callTool(env, editorToken, "write", { action: "rows", args: { path: SHEET, append: [{ id: "b" }] } });
    assert.equal(refusedRows.isError, true, JSON.stringify(refusedRows));
    assert.match(refusedRows.content[0].text, /does not act for that position/);
    const rows = await callTool(env, ownerToken, "write", { action: "rows", args: { path: SHEET, append: [{ id: "c" }] } });
    assert.notEqual(rows.isError, true, JSON.stringify(rows));
    const sheet = await (await notes.get(SHEET)).text();
    assert.doesNotMatch(sheet, /written_by|---/);
    assert.match(sheet, /\nc\n?$/);

    // Anywhere outside a position's folder, the editor's save goes as before.
    await notes.put("organization/plan.md", "# Plan\n");
    const plan = await (await collaborate(env, editorToken, { path: "organization/plan.md" })).json();
    const planned = await collaborate(env, editorToken, { path: "organization/plan.md", replacement: { expectedEtag: plan.etag, text: "# Plan\nmore\n" } });
    assert.equal(planned.status, 200);
  } finally {
    restore();
  }
});

/** A store as the gateway builds one for the app: signed in as `userId` with `role`, its notes in the object. */
function appStore({ userId = "editor-two", role = "editor" } = {}) {
  const client = {
    readDecision: async () => ({ ok: false, reason: "missing" }),
    mail: { bound: async () => ({ served: true, bots: [] }) },
  };
  return {
    env: { CONTEXT_ORG_CORE: "on" },
    actor: { workspaceId: "ws-acme", workspaceSlug: "acme", userId, clientId: "context_console", grantId: "grant-app", role },
    objectReading: { home: "object", workspaceId: "ws-acme", scope: "team", userId, client },
  };
}

const appSave = (store, body) =>
  handleNoteWrite(
    new Request("https://gateway.test/files/write", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspaceId: "ws-acme", ...body }) }),
    store,
    { actorClientId: "context_console", workspaceId: "ws-acme", scope: "team", scopes: ["context:read", "context:write"] },
  );

test("the app's whole-note save refuses a position's record, a sheet included, before handing anything to the control plane", async () => {
  for (const path of [LESSON, "organization/positions/lead/handovers/log.csv"]) {
    const refused = await appSave(appStore(), { path, text: "# x\n" });
    assert.equal(refused.status, 403, path);
    const answer = await refused.json();
    assert.equal(answer.code, POSITION_READ_ONLY);
    assert.doesNotMatch(answer.message, /lead/);
  }
  // A position's record in a bot's folder is refused the same way, with where it belongs.
  const stray = await appSave(appStore(), { path: "bots/acme/vale/lesson.md", text: "---\nposition: pos-3\n---\nx\n" });
  assert.equal(stray.status, 403);
  assert.match((await stray.json()).message, /belongs with the position/);
});

test("a sheet in a position's folder is checked like any record and never signed: its rows stay a sheet", async () => {
  const path = "organization/positions/lead/handovers/log.csv";
  const owner = await positionMemoryEdit(appStore({ userId: "owner-one", role: "owner" }), path, "id:text\n");
  assert.equal(owner.sign("id:text\na\n"), "id:text\na\n");
  const lesson = await positionMemoryEdit(appStore({ userId: "owner-one", role: "owner" }), LESSON, "# x\n");
  assert.match(lesson.sign("# x\n"), /^written_by: "owner-one as owner"$/m);
  assert.ok((await positionMemoryEdit(appStore(), path, "id:text\n")).refusal);

});

test("signing after a live edit adds nothing when the text is already signed, and gives way to a later edit", async () => {
  const calls = [];
  const store = { replaceInObject: async (path, input) => (calls.push(input), { served: true, error: { code: "CONFLICT", message: "moved on" } }) };
  const sign = (text) => (text.includes("written_by") ? text : `---\nwritten_by: "x"\n---\n${text}`);
  assert.equal(await signLiveEdit(store, LESSON, { text: "---\nwritten_by: \"x\"\n---\nok\n", etag: "e1" }, sign), null);
  assert.equal(calls.length, 0);
  // A later edit landed first: nothing is forced over it, and that edit signs on its own commit.
  assert.equal(await signLiveEdit(store, LESSON, { text: "ok\n", etag: "e1" }, sign), null);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].expectedEtag, "e1");
});
