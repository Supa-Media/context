/**
 * An owner takes words out of a note for good (`src/tools/notes/redact.js`,
 * `docs/decisions/collaboration.md`, "An owner may purge a note's earlier versions"): `write_note { redact }`
 * through the worker, as an AI client calls it.
 *
 * Sabotage, each confirmed to fail a case here:
 *  - drop the owner check in `redact.js` and the editor's call purges;
 *  - skip `purgeHistory` and the removed words are still in the history keys;
 *  - put the phrase in the audit details and the audit check finds it.
 */
import { notesOnObjects } from "./objectHomes.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import * as Y from "yjs";

import worker from "../src/index.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub } from "./controlPlaneStub.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const encoder = new TextEncoder();
const NEEDLE = "555-0100";
const PHRASE = `Tess's phone is ${NEEDLE}`;
const HISTORY = ".context/collaboration/";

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
    async delete(key, options = {}) {
      const current = objects.get(key);
      if (current && options.onlyIf?.etagMatches && current.etag !== options.onlyIf.etagMatches) return null;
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

/** Every string the history holds, each Yjs snapshot read for every character it keeps, deleted ones too. */
function historyText(store) {
  const out = [];
  const snapshot = (base64) => {
    try {
      const doc = new Y.Doc({ gc: false });
      Y.applyUpdate(doc, Buffer.from(base64, "base64"));
      const all = [];
      const deleted = [];
      for (let item = doc.getText("note")._start; item; item = item.right) {
        if (!item.content?.str) continue;
        all.push(item.content.str);
        if (item.deleted) deleted.push(item.content.str);
      }
      return `${all.join("")}\n${deleted.join("")}`;
    } catch {
      return "";
    }
  };
  const walk = (value) => {
    if (typeof value === "string") {
      out.push(value);
      if (value.length >= 16 && /^[A-Za-z0-9+/]+={0,2}$/.test(value)) out.push(snapshot(value));
    } else if (value && typeof value === "object") for (const inner of Object.values(value)) walk(inner);
  };
  for (const [key, value] of store.objects) {
    if (!key.startsWith(HISTORY)) continue;
    out.push(value.text);
    try {
      walk(JSON.parse(value.text));
    } catch {
      // Raw text is already in.
    }
  }
  return out.join("\n");
}

const privacy = `---\nrole: privacy-manifest\nversion: 1\n---\n\n# Brain Privacy Map\n\n<!-- BEGIN BRAIN PRIVACY RULES -->\n\n\`\`\`yaml\ndefault_visibility: private\nfolder_defaults:\n  team: team\n\`\`\`\n\n<!-- END BRAIN PRIVACY RULES -->\n`;

async function post(env, token, url, body) {
  const response = await worker.fetch(
    new Request(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    env,
    { waitUntil() {} },
  );
  return response;
}

async function callTool(env, token, name, args) {
  const response = await post(env, token, "https://gateway.test/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  const body = await response.json();
  return body.result ?? body.error;
}

const textOf = (result) => result?.content?.map((part) => part.text ?? "").join("\n") ?? JSON.stringify(result);

const OWNER = "cat_redact_owner_00000000000000000000000";
const EDITOR = "cat_redact_editor_0000000000000000000000";
const OTHER = "cat_redact_other_00000000000000000000000";
const PATH = "team/evening.md";
const BODY = `# Evening\n\nNotes from the call.\n\n${PHRASE}.\n\n\`\`\`mail\n- 2026-11-29T23:00:00.000Z lead (Claude) to everyone: call ${PHRASE} tomorrow\n\`\`\`\n`;

let primary;
let other;
let env;
let restore;

/** The note's Markdown in the bucket. */
const markdown = (store = primary) => store.objects.get(PATH)?.text ?? "";

/** The note as the history engine took it: written, then edited through the collaboration route so a document exists. */
async function seedEdited(store, token) {
  await store.put(PATH, BODY);
  const read = await post(env, token, "https://gateway.test/collaboration", { path: PATH });
  const opened = await read.json();
  // Somebody edits the phrase out by hand: the text no longer says it, its history still does.
  const cleaned = opened.text.replace(`\n${PHRASE}.\n`, "\n");
  const saved = await post(env, token, "https://gateway.test/collaboration", { path: PATH, replacement: { expectedEtag: opened.etag, text: cleaned } });
  assert.equal(saved.status, 200);
  return opened.documentId;
}

before(async () => {
  primary = bucket();
  other = bucket();
  const controlPlane = createControlPlaneStub();
  restore = controlPlane.install();
  const caps = { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true };
  controlPlane.addWorkspace("ws_redact", "redact", { provider: "r2-binding", bindingName: "REDACT_BUCKET", capabilities: caps, status: "active" });
  controlPlane.addWorkspace("ws_redact_other", "redact-other", { provider: "r2-binding", bindingName: "OTHER_BUCKET", capabilities: caps, status: "active" });
  await primary.put("privacy.md", privacy);
  await other.put("privacy.md", privacy);
  await controlPlane.addGrant({ accessToken: OWNER, workspaceId: "ws_redact", role: "owner", scopes: ["context:read", "context:write", "context:private"], clientId: "redact-owner", userId: "owner" });
  await controlPlane.addGrant({ accessToken: EDITOR, workspaceId: "ws_redact", role: "editor", scopes: ["context:read", "context:write", "context:private"], clientId: "redact-editor", userId: "editor" });
  await controlPlane.addGrant({ accessToken: OTHER, workspaceId: "ws_redact_other", role: "owner", scopes: ["context:read", "context:write", "context:private"], clientId: "redact-other", userId: "other" });
  env = {
    CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN,
    TEX_STORE: texStoreNamespace().namespace,
    GATEWAY_SECRET,
    NATIVE_BINDINGS: "REDACT_BUCKET,OTHER_BUCKET",
    REDACT_BUCKET: primary,
    OTHER_BUCKET: other,
  };
  controlPlane.serveTreesFrom(env);
  notesOnObjects(controlPlane, env);
});

after(() => restore?.());

test("an editor is refused, and nothing changes: not the text, not the history", async () => {
  await seedEdited(primary, OWNER);
  assert.ok(historyText(primary).includes(NEEDLE), "the history keeps the words edited out: the reason this exists");
  const beforeText = markdown();
  const beforeKeys = [...primary.objects.keys()].filter((key) => key.startsWith(HISTORY)).sort();

  for (const redact of [{ purge: true }, { phrase: NEEDLE }]) {
    const answer = await callTool(env, EDITOR, "write_note", { path: PATH, redact });
    assert.equal(answer.isError, true);
    assert.match(textOf(answer), /only an owner/);
  }
  assert.equal(markdown(), beforeText);
  assert.deepEqual([...primary.objects.keys()].filter((key) => key.startsWith(HISTORY)).sort(), beforeKeys);
  assert.ok(historyText(primary).includes(NEEDLE));
});

test("another workspace's owner cannot reach this note: their call acts in their own workspace only", async () => {
  const beforeText = markdown();
  const answer = await callTool(env, OTHER, "write_note", { path: PATH, redact: { phrase: NEEDLE } });
  assert.equal(answer.isError, true);
  assert.match(textOf(answer), /not found/);
  const across = await callTool(env, OTHER, "write_note", { path: PATH, context: "@redact", redact: { purge: true } });
  assert.equal(across.isError, true);
  assert.equal(markdown(), beforeText);
  assert.ok(historyText(primary).includes(NEEDLE));
  assert.equal(other.objects.has(PATH), false);
});

test("an owner rewrites the phrase in the note and its mail, and its earlier versions are purged", async () => {
  const answer = await callTool(env, OWNER, "write_note", { path: PATH, redact: { phrase: NEEDLE, with: "[number removed]" } });
  assert.notEqual(answer.isError, true, textOf(answer));
  assert.match(textOf(answer), /replaced: 1/);
  assert.match(textOf(answer), /purged: the note's earlier versions are gone/);

  const text = markdown();
  assert.ok(!text.includes(NEEDLE), text);
  assert.match(text, /lead \(Claude\) to everyone: call Tess's phone is \[number removed\] tomorrow/);
  assert.ok(!historyText(primary).includes(NEEDLE));
});

test("the audit names who redacted and never the words", async () => {
  const audit = [...primary.objects].filter(([key]) => key.startsWith(".context/audit/")).map(([, value]) => JSON.parse(value.text));
  const redacted = audit.filter((row) => row.action === "redact_note");
  assert.equal(redacted.length, 1);
  assert.equal(redacted[0].actor_user_id, "owner");
  assert.equal(redacted[0].actor_client_id, "redact-owner");
  assert.equal(redacted[0].workspace_id, "ws_redact");
  assert.equal(redacted[0].details.replaced, 1);
  assert.equal(redacted[0].details.purged, true);
  for (const row of audit) {
    assert.ok(!JSON.stringify(row).includes(NEEDLE));
    assert.ok(!JSON.stringify(row).includes("[number removed]"));
  }
});

test("after the purge the note is edited together again: a new document, and two writers merge", async () => {
  const read = await post(env, OWNER, "https://gateway.test/collaboration", { path: PATH });
  const opened = await read.json();
  assert.equal(read.status, 200);
  assert.ok(!opened.text.includes(NEEDLE));
  const human = await post(env, OWNER, "https://gateway.test/collaboration", { path: PATH, replacement: { expectedEtag: opened.etag, text: `${opened.text}Human line.\n` } });
  const agent = await post(env, OWNER, "https://gateway.test/collaboration", { path: PATH, replacement: { expectedEtag: opened.etag, text: `${opened.text}Agent line.\n` } });
  assert.equal(human.status, 200);
  const merged = await agent.json();
  assert.ok(merged.text.includes("Human line.") && merged.text.includes("Agent line."));
  assert.ok(!historyText(primary).includes(NEEDLE));
});

test("a purge with nothing kept says so, and a bad shape is refused before anything is read", async () => {
  await callTool(env, OWNER, "write_note", { path: PATH, redact: { purge: true } });
  const again = await callTool(env, OWNER, "write_note", { path: "team/never-edited.md", content: "# Plain\n" });
  assert.notEqual(again.isError, true, textOf(again));
  const nothing = await callTool(env, OWNER, "write_note", { path: "team/never-edited.md", redact: { purge: true } });
  assert.notEqual(nothing.isError, true, textOf(nothing));
  for (const redact of [{}, { purge: false }, { phrase: "" }, { phrase: "x", with: "xx" }, { phrase: "<!--c:a1-->" }]) {
    const refused = await callTool(env, OWNER, "write_note", { path: PATH, redact });
    assert.equal(refused.isError, true, JSON.stringify(redact));
  }
});

test("the six tools reach it as a write whose args carry redact, with the same owner check", async () => {
  const refused = await callTool(env, EDITOR, "write", { path: PATH, args: { redact: { purge: true } } });
  assert.equal(refused.isError, true);
  assert.match(textOf(refused), /only an owner/);
  const done = await callTool(env, OWNER, "write", { path: PATH, args: { redact: { purge: true } } });
  assert.notEqual(done.isError, true, textOf(done));
  assert.match(textOf(done), /purged:/);
});
