/**
 * A whole-note save that leaves out the note's comments keeps them, and says so (SUPA-420, `docs/decisions/comments.md`,
 * "A whole save keeps every comment"): through the worker, each client's save through its own endpoint and tool.
 * What is kept from a mangled block, and where a thread goes back, is `keepComments.test.mjs`.
 *
 * Sabotage, each confirmed to fail a case here:
 *  - leave the step out of `write.js`: every save path loses the comment and says nothing;
 *  - skip encrypted notes in `writeComments.js`: the encrypted note's comment is gone;
 *  - drop `commentsOwn` from `comment.js` or `redact.js`: the deleted comment, or the redacted words, come back;
 * Taking `commentsOwn` from the call's arguments fails none: the tools' schemas refuse an unknown argument first, so the
 * switch is out of a call's reach twice over. The case for it holds the outcome, whichever of the two is lost.
 */
import { notesOnObjects } from "./objectHomes.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import worker from "../src/index.js";
import comments from "../../../packages/shared/src/comments.cjs";
import { isEncryptedNote } from "../src/encryption.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub } from "./controlPlaneStub.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const { addThread, appendEvent, applyChanges, findAnchors, parseComments } = comments;
const encoder = new TextEncoder();
const KEY = "QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUE=";
const OWNER = "cat_keep_comments_owner_0000000000000000";
const PEER = "cat_keep_comments_peer_00000000000000000";
const PRIVACY = "---\nrole: privacy-manifest\nversion: 1\n---\n\n<!-- BEGIN BRAIN PRIVACY RULES -->\n\n```yaml\ndefault_visibility: private\nfolder_defaults:\n  team: team\n```\n\n<!-- END BRAIN PRIVACY RULES -->\n";
const TEXT = "# Launch\n\nWe ship on Friday.\n\nThe price is five.\n";
const REWRITTEN = "# Launch plan\n\nWe ship on Friday.\n\nThe price is six.\n";
const SECRET = "why not Monday";

function bucket() {
  const objects = new Map();
  let sequence = 0;
  return {
    objects,
    async get(key) {
      const held = objects.get(key);
      return held ? { etag: held.etag, text: async () => held.text, arrayBuffer: async () => encoder.encode(held.text).buffer } : null;
    },
    async put(key, value, { onlyIf } = {}) {
      const current = objects.get(key);
      if ((onlyIf?.absent === true || onlyIf?.etagDoesNotMatch === "*") && current) return null;
      if (onlyIf?.etagMatches && current?.etag !== onlyIf.etagMatches) return null;
      const etag = `e${++sequence}`;
      objects.set(key, { etag, text: typeof value === "string" ? value : new TextDecoder().decode(value) });
      return { etag };
    },
    async delete(key) {
      objects.delete(key);
    },
    async list({ prefix = "" } = {}) {
      return { objects: [...objects].filter(([key]) => key.startsWith(prefix)).map(([key, held]) => ({ key, size: held.text.length, etag: held.etag })), truncated: false };
    },
  };
}

let store;
let env;
let restore;
before(async () => {
  store = bucket();
  const controlPlane = createControlPlaneStub();
  restore = controlPlane.install();
  controlPlane.addWorkspace("ws_keep", "keep", {
    provider: "r2-binding",
    bindingName: "KEEP_BUCKET",
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    status: "active",
    encryptionKey: { current: "k1", keys: { k1: KEY } },
  });
  await store.put("privacy.md", PRIVACY);
  for (const [accessToken, role, userId] of [[OWNER, "owner", "owner"], [PEER, "editor", "peer"]]) {
    await controlPlane.addGrant({ accessToken, workspaceId: "ws_keep", role, scopes: ["context:read", "context:write", "context:private"], clientId: `keep-${userId}`, userId });
  }
  env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET, NATIVE_BINDINGS: "KEEP_BUCKET", KEEP_BUCKET: store };
  controlPlane.serveTreesFrom(env);
  notesOnObjects(controlPlane, env);
});
after(() => restore?.());

async function call(endpoint, name, args, token = OWNER) {
  const response = await worker.fetch(
    new Request(`https://gateway.test${endpoint}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }),
    env,
    { waitUntil() {} },
  );
  const body = await response.json();
  return body.result ?? { isError: true, content: [{ type: "text", text: JSON.stringify(body.error) }] };
}
const mcp = (name, args, token) => call("/mcp", name, args, token);
const textOf = (result) => result.content.map((part) => part.text ?? "").join("\n");
const done = (result) => (assert.notEqual(result.isError, true, textOf(result)), textOf(result));
const refused = (result, words) => (assert.equal(result.isError, true, textOf(result)), assert.match(textOf(result), words));
const stored = (path) => store.objects.get(path)?.text;
const read = async (path) => {
  const text = done(await mcp("read_note", { path }));
  return { etag: /^etag: (\S+)$/m.exec(text)[1], body: text.slice(text.indexOf("\n\n") + 2) };
};
const threads = (text) => parseComments(text).threads.map(({ id, status, events }) => [id, status, ...events.map(({ author, text: words }) => `${author}: ${words}`)]);
/** The words a thread is on in `text`, or null. */
const wordsAt = (text, id) => {
  const at = findAnchors(text).get(id);
  return at ? text.slice(at.from, at.to) : null;
};

let made = 0;
/** A note with a comment by a person and a reply to it. */
async function commented(extra = "") {
  const path = `team/note-${++made}.md`;
  const added = addThread(TEXT + extra, { quote: "ship on Friday", author: "@nora", body: "is it ready?", at: "2026-12-01T10:00:00Z", id: "aaaa" });
  const text = applyChanges(TEXT + extra, added.changes);
  await store.put(path, applyChanges(text, appendEvent(text, { thread: "aaaa", kind: "comment", author: "@sam", body: SECRET, at: "2026-12-01T11:00:00Z" }).changes));
  return path;
}
const KEPT = [["aaaa", "open", "@nora: is it ready?", `@sam: ${SECRET}`]];

const PATHS = {
  "write_note": async (path, content, etag) => mcp("write_note", { path, content, expected_etag: etag }),
  "write, the six tools' save": async (path, content, etag) => mcp("write", { path, content, expected_etag: etag }),
  "ChatGPT update_note": async (path, content, etag) => call("/mcp/chatgpt/v2", "update_note", { path, content, expected_etag: etag }),
  "ChatGPT save_notes": async (path, content, etag) => call("/mcp/chatgpt/v2", "save_notes", { notes: [{ path, content, expected_etag: etag }] }),
  "update_note on ChatGPT's older endpoint": async (path, content, etag) => call("/mcp/chatgpt", "update_note", { path, content, expected_etag: etag }),
};
const DELETE_WITH = { "ChatGPT update_note": "delete_comment", "ChatGPT save_notes": "delete_comment", "update_note on ChatGPT's older endpoint": "the Context app" };

for (const [name, save] of Object.entries(PATHS)) {
  test(`${name}: a comment and its reply left out are kept, on their words, and the answer says so`, async () => {
    const path = await commented();
    const answer = done(await save(path, REWRITTEN, (await read(path)).etag));
    assert.match(answer, /"?comments"?: ?"?this save left out or changed 1 comment thread, so it was kept\. To delete a comment, use /);
    assert.ok(answer.includes(`use ${DELETE_WITH[name] ?? "write action comment with action delete"}`), answer);
    assert.ok(!answer.includes(SECRET) && !answer.includes("is it ready"), "the answer never repeats a comment");
    assert.deepEqual(threads(stored(path)), KEPT);
    assert.equal(wordsAt(stored(path), "aaaa"), "ship on Friday");
    assert.ok(stored(path).includes("The price is six."));
    assert.deepEqual(threads((await read(path)).body), KEPT);
  });

  test(`${name}: the words are gone, so the thread stays without a place and the answer says so`, async () => {
    const path = await commented();
    const answer = done(await save(path, "# Launch\n\nNothing is settled.\n", (await read(path)).etag));
    assert.match(answer, /so it was kept; 1 no longer has its words in the text \(gone, or there more than once\), so it stays without a place\./);
    assert.deepEqual(threads(stored(path)), KEPT);
    assert.equal(wordsAt(stored(path), "aaaa"), null);
  });

  test(`${name}: a save from before a new comment or a deleted one is refused, and neither is undone`, async () => {
    const path = await commented();
    const older = (await read(path)).etag;
    done(await mcp("write_note", { path, comment: { action: "add", quote: "price is five", text: "too low" } }));
    refused(await save(path, REWRITTEN, older), /conflict/);
    assert.equal(threads(stored(path)).length, 2);
    const added = threads(stored(path))[1][0];
    const between = (await read(path)).etag;
    done(await mcp("write_note", { path, comment: { action: "delete", thread: added } }));
    refused(await save(path, REWRITTEN, between), /conflict/);
    assert.deepEqual(threads(stored(path)), KEPT);
  });
}

test("a save that carries the comments unchanged stores exactly what it sent, and says nothing about them", async () => {
  const path = await commented();
  const { etag, body } = await read(path);
  const next = body.replace("price is five", "price is six");
  assert.ok(!done(await mcp("write_note", { path, content: next, expected_etag: etag })).includes("comments:"));
  assert.equal(stored(path), next);
  const plain = `team/plain-${++made}.md`;
  await store.put(plain, TEXT);
  assert.ok(!done(await mcp("write_note", { path: plain, content: REWRITTEN, expected_etag: (await read(plain)).etag })).includes("comments:"));
  assert.equal(stored(plain), REWRITTEN);
});

test('a note emptied with replace: "whole" keeps its comments', async () => {
  const path = await commented();
  done(await mcp("write_note", { path, content: "", replace: "whole", expected_etag: (await read(path)).etag }));
  assert.deepEqual(threads(stored(path)), KEPT);
  assert.ok(!stored(path).includes("Launch"));
});

test("a resolved thread stays resolved, and the note's mail is still kept beside its comments", async () => {
  const path = await commented("\n```mail\n- 2026-12-01T09:00:00.000Z lead (Claude) to everyone: start here\n```\n");
  done(await mcp("write_note", { path, comment: { action: "resolve", thread: "aaaa" } }));
  const answer = done(await mcp("write_note", { path, content: REWRITTEN, expected_etag: (await read(path)).etag }));
  assert.match(answer, /\nmail: this save left out the note's mail/);
  assert.match(answer, /\ncomments: this save left out/);
  assert.equal(threads(stored(path))[0][1], "resolved");
  assert.match(stored(path), /^- 2026-12-01T09:00:00\.000Z lead \(Claude\) to everyone: start here$/m);
});

test("an encrypted note keeps its comments, and stays encrypted", async () => {
  const path = await commented();
  done(await mcp("set_encryption", { path, encrypted: true }));
  assert.ok(isEncryptedNote(stored(path)));
  for (const pass of [(etag) => ({ expected_etag: etag }), () => ({})]) {
    const answer = done(await mcp("write_note", { path, content: REWRITTEN, ...pass((await read(path)).etag) }));
    assert.match(answer, /so it was kept/);
    assert.ok(isEncryptedNote(stored(path)) && !stored(path).includes(SECRET));
    const { body } = await read(path);
    assert.deepEqual(threads(body), KEPT);
    assert.equal(wordsAt(body, "aaaa"), "ship on Friday");
  }
  // `redact` cannot reach an encrypted note, and what it says to do instead works.
  const told = await mcp("write_note", { path, redact: { phrase: SECRET } });
  refused(told, /That leaves its comments as they are: delete the comment that holds the words, or decrypt the note/);
  done(await mcp("set_encryption", { path, encrypted: false }));
  done(await mcp("write_note", { path, redact: { phrase: SECRET } }));
  assert.ok(!stored(path).includes(SECRET));
});

test("deleting stays its own action: your own comment goes and stays gone, someone else's is refused", async () => {
  const path = await commented();
  done(await mcp("write_note", { path, comment: { action: "reply", thread: "aaaa", text: "my own reply" } }));
  assert.equal(threads(stored(path))[0].length, 5);
  const gone = done(await mcp("write_note", { path, comment: { action: "delete", thread: "aaaa" } }));
  assert.ok(!gone.includes("was kept"), gone);
  assert.deepEqual(threads(stored(path)), KEPT);
  refused(await mcp("write_note", { path, comment: { action: "delete", thread: "aaaa" } }), /only your own comments can be deleted/);
  done(await mcp("write_note", { path, comment: { action: "add", quote: "price is five", text: "a thread of mine" } }));
  const [, [mine]] = threads(stored(path));
  done(await call("/mcp/chatgpt/v2", "delete_comment", { path, thread: mine }));
  assert.deepEqual(threads(stored(path)), KEPT);
  done(await mcp("write_note", { path, content: REWRITTEN, expected_etag: (await read(path)).etag }));
  assert.deepEqual(threads(stored(path)), KEPT, "a later save brings back only what was still there");
});

test("an owner's redact changes words inside a comment, and an older save does not bring them back", async () => {
  const path = await commented();
  const older = (await read(path)).etag;
  done(await mcp("write_note", { path, redact: { phrase: SECRET, with: "[gone]" } }));
  assert.deepEqual(threads(stored(path)), [["aaaa", "open", "@nora: is it ready?", "@sam: [gone]"]]);
  for (const save of [PATHS["write_note"], PATHS["ChatGPT update_note"]]) refused(await save(path, REWRITTEN, older), /conflict/);
  assert.ok(!stored(path).includes(SECRET));
  done(await mcp("write_note", { path, content: REWRITTEN, expected_etag: (await read(path)).etag }));
  assert.ok(!stored(path).includes(SECRET));
});

test("no save can ask for the way through that delete and redact have", async () => {
  for (const [endpoint, tool] of [["/mcp", "write_note"], ["/mcp", "write"], ["/mcp/chatgpt/v2", "update_note"], ["/mcp/chatgpt", "update_note"]]) {
    for (const extra of [{ commentsOwn: true }, { options: { commentsOwn: true } }, { noteWrite: { commentsOwn: true } }, { args: { commentsOwn: true } }]) {
      const path = await commented();
      await call(endpoint, tool, { path, content: REWRITTEN, expected_etag: (await read(path)).etag, ...extra });
      assert.deepEqual(threads(stored(path)), KEPT, `${endpoint} ${tool} ${JSON.stringify(extra)}`);
    }
  }
});

test("another member's save keeps them too, and two saves at once leave them whole", async () => {
  const path = await commented();
  const { etag } = await read(path);
  const both = await Promise.all([OWNER, PEER].map((token) => mcp("write_note", { path, content: REWRITTEN.replace("six", token === PEER ? "seven" : "eight"), expected_etag: etag }, token)));
  assert.equal(both.filter((each) => each.isError).length, 1);
  assert.deepEqual(threads(stored(path)), KEPT);
});

test("CONTEXT_KEEP_COMMENTS off is the rollback: a save stores what it sent, as before", async () => {
  const path = await commented();
  const { etag } = await read(path);
  env.CONTEXT_KEEP_COMMENTS = "off";
  try {
    assert.ok(!done(await mcp("write_note", { path, content: REWRITTEN, expected_etag: etag })).includes("comments:"));
    assert.equal(stored(path), REWRITTEN);
  } finally {
    delete env.CONTEXT_KEEP_COMMENTS;
  }
});
