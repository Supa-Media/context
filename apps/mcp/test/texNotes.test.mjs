/**
 * `tex_notes` (`src/tools/texNotes.js`): a file's bytes for Tex's upload box and the tree a check-in lists, read by
 * Context through the Tex service's door instead of by Tex from the store. Adversarial: a model cannot reach it, a path outside what it may read (another workspace's, plumbing, a
 * note, a file the rules hide) is never read, an argument cannot point it at another store, and what Tex gets back
 * is the same after the trip over the service binding (JSON) as in-process.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-28):
 *
 * 1. `fileBytes` without its `canSee` check: "a file the rules hide is not found" fails.
 * 2. That, and `fileBytesPath` without its `isPlumbing` check: "plumbing, notes and other workspaces' paths are
 *    never read" fails too (the downloads key is read). `isPlumbing` alone dropped passes: `canSee` hides a dot
 *    folder as well, so the two are one check made twice, as `read_file`'s path rules and `canSee` are.
 * 3. `plainObject` passing `uploaded` through as it is: "over the binding the tree's times are still numbers" fails.
 * 4. `teamSees` answering `{ team: true }` without asking the rules (2026-11-29): "whether the members read a path is
 *    the rules' answer" fails, and so does `agentGroupGuests.test.mjs` (a home-only chat's move out is not refused
 *    first). Its `isPlumbing` check dropped passes: `canSee` hides a dot folder as well.
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { callTexAction as doorAction, callToolForSession } from "../src/tools/session.js";
import { callTool } from "../src/tools/dispatch.js";
import { toolDefinitions } from "../src/tools/registry.js";
import { MAX_FILE_BYTES } from "../src/tools/readFile.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";

const PDF = "%PDF-1.4 receipt";
const RULES = { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "private", visibility: "private" }], notes: [] };
const session = (scope = "private", extra = {}) => ({ scope, scopes: [], workspaceId: "ws_1", actorUserId: "u1", actorClientId: "context_texts", ...extra });

/** One `tex_notes` call as Tex's client makes it, as the session stands for: the structured answer, or a throw. */
async function notes(store, who, args) {
  const result = await doorAction({ name: "tex_notes", arguments: args }, store, who);
  if (result?.isError === true || result?.structuredContent === undefined) throw new Error(String(result?.content?.[0]?.text ?? "tex_notes failed").slice(0, 120));
  return result.structuredContent;
}
const noteFileBytes = (store, who, path) => notes(store, who, { do: "file_bytes", path });

/** A workspace with a receipt, a private file, a note and a plumbing file of the same type, every read recorded. */
async function workspace({ rules = RULES, files = {} } = {}) {
  const raw = createMemoryStore();
  const read = [];
  const get = raw.get.bind(raw);
  raw.get = async (key) => {
    read.push(key);
    return await get(key);
  };
  const seed = { "files/receipt.pdf": PDF, "private/tax.pdf": "%PDF-1.4 tax", "notes/a.md": "# A", ".context/agent/downloads/1-l-x.pdf": "%PDF-1.4 kept", ...files };
  for (const [key, text] of Object.entries(seed)) await raw.put(key, text);
  const store = rules === null ? raw : withPrivacyAuthority(raw, { rules });
  return { store, read };
}

const bytesOf = (answer) => Buffer.from(answer.data, "base64").toString("latin1");
const fileReads = (read) => read.filter((key) => key !== "privacy.md");

test("a model cannot reach tex_notes: no model's dispatcher knows it", async () => {
  const { store, read } = await workspace();
  const args = { do: "file_bytes", path: "files/receipt.pdf" };
  for (const answer of [
    await callToolForSession({ name: "tex_notes", arguments: args }, store, session()).catch((error) => ({ thrown: error })),
    await callToolForSession({ name: "tex_notes", arguments: args }, store, session(), { legacy: true }).catch((error) => ({ thrown: error })),
    await callTool("tex_notes", args, store, "private").catch((error) => ({ thrown: error })),
  ]) {
    assert.ok(answer.thrown || answer.isError === true, "refused");
    assert.doesNotMatch(JSON.stringify(answer.content ?? ""), /receipt/);
  }
  assert.deepEqual(fileReads(read).filter((key) => key === "files/receipt.pdf"), [], "the file was never read");
  assert.equal(toolDefinitions().some((tool) => tool.name === "tex_notes"), false, "never advertised");
  assert.equal(/tex_notes/.test(readFileSync(new URL("../src/tools/dispatch.js", import.meta.url), "utf8")), false, "the dispatcher has no case for it");
});

test("a file in their notes comes back as it is stored", async () => {
  const { store } = await workspace();
  const answer = await noteFileBytes(store, session(), "files/receipt.pdf");
  assert.equal(answer.found, true);
  assert.equal(answer.size, PDF.length);
  assert.equal(bytesOf(answer), PDF);
});

test("plumbing, notes and other workspaces' paths are never read", async () => {
  const { store, read } = await workspace();
  for (const path of [".context/agent/downloads/1-l-x.pdf", "notes/a.md", "@band/files/receipt.pdf", "files/../.context/agent/downloads/1-l-x.pdf", ".obsidian/x.pdf", "", 7, null]) {
    assert.deepEqual(await noteFileBytes(store, session(), path), { found: false }, String(path));
  }
  assert.deepEqual(fileReads(read), [], "no file was read for any of them");
});

test("a file the rules hide is not found, and one with no rules to judge by is not found either", async () => {
  const team = await workspace();
  assert.deepEqual(await noteFileBytes(team.store, session("team"), "private/tax.pdf"), { found: false });
  assert.deepEqual(fileReads(team.read), [], "the hidden file was never read");
  assert.equal((await noteFileBytes(team.store, session("private"), "private/tax.pdf")).found, true, "its owner reads it");
  const unruled = await workspace({ rules: null });
  assert.deepEqual(await noteFileBytes(unruled.store, session(), "files/receipt.pdf"), { found: false }, "fails closed");
  assert.deepEqual(fileReads(unruled.read), []);
});

test("no argument points it at another workspace's store", async () => {
  const mine = await workspace({ files: {} });
  const theirs = await workspace({ files: { "files/theirs.pdf": "%PDF-1.4 theirs" } });
  const asked = { do: "file_bytes", path: "files/theirs.pdf", context: "@theirs", workspace: "ws_2", store: theirs.store };
  const answer = await doorAction({ name: "tex_notes", arguments: asked }, mine.store, session());
  assert.deepEqual(answer.structuredContent, { found: false });
  assert.deepEqual(fileReads(theirs.read), [], "the other store was never read");
});

test("a file past what a page is given is told by its size, and its bytes are not sent back", async () => {
  const big = "x".repeat(MAX_FILE_BYTES + 1);
  const { store } = await workspace({ files: { "files/big.pdf": big } });
  const answer = await noteFileBytes(store, session(), "files/big.pdf");
  assert.deepEqual(answer, { found: true, size: big.length, data: null });
});

test("the door answers a known do and nothing else", async () => {
  const { store } = await workspace();
  for (const args of [{ do: "put", path: "files/receipt.pdf" }, { do: "delete" }, {}, null, ["file_bytes"]]) {
    const answer = await doorAction({ name: "tex_notes", arguments: args }, store, session());
    assert.equal(answer.isError, true, JSON.stringify(args));
  }
});

test("whether the members read a path is the rules' answer, and no path it may not name is judged", async () => {
  // A home-only chat's move out of what it reads is refused by this answer in Tex's Worker (`groupGuests.js`).
  const { store } = await workspace({ rules: { ...RULES, folders: [...RULES.folders, { prefix: "notes", visibility: "team" }] } });
  const team = async (path) => (await doorAction({ name: "tex_notes", arguments: { do: "team_can_see", path } }, store, session())).structuredContent;
  assert.deepEqual(await team("notes/a.md"), { team: true });
  assert.deepEqual(await team("private/tax.pdf"), { team: false }, "a private folder is not the members'");
  for (const path of [".context/x.md", "privacy.md", "@band/notes/a.md", "notes/../.context/x.md", "", 7, null]) {
    assert.deepEqual(await team(path), { team: false }, String(path));
  }
  const unruled = await workspace({ rules: null });
  const failed = await doorAction({ name: "tex_notes", arguments: { do: "team_can_see", path: "notes/a.md" } }, unruled.store, session());
  assert.deepEqual(failed.structuredContent, { team: false }, "rules it can't read are a no");
});

/** A store whose tree has two notes, one changed at 2_000, and the requests it was asked. */
function treeStore() {
  const asked = [];
  const entries = [
    { path: "notes/old.md", etag: "e1", updatedAt: 500, size: 3 },
    { path: "notes/new.md", etag: "e2", updatedAt: 2_000, size: 4, noteId: "n2" },
  ];
  return {
    asked,
    store: {
      async treeManifest(page, options) {
        asked.push({ page, options });
        return { served: true, entries: page.changedSince === undefined ? entries : entries.filter((entry) => entry.updatedAt > page.changedSince), cursor: null };
      },
    },
  };
}

/** `store` with its door over a stand-in for the `CONTEXT_MCP` binding: each call goes as JSON and comes back as JSON. */
function overBinding(store) {
  const bound = Object.create(store);
  bound.env = {
    CONTEXT_MCP: {
      async fetch(request) {
        assert.equal(new URL(request.url).pathname, "/tex-mcp/action");
        const body = await request.json();
        const result = await doorAction(body.params, store, session());
        return Response.json({ jsonrpc: "2.0", id: body.id, result: JSON.parse(JSON.stringify(result)) });
      },
    },
  };
  return bound;
}

test("over the binding the tree's times are still numbers, and a check-in's changed tree lists what changed since", async () => {
  for (const through of [(store) => store, overBinding]) {
    const { store } = treeStore();
    const s = session("private", { grantToken: "grant-token-for-test" });
    const whole = await notes(through(store), s, { do: "tree_entries", timeout_ms: 25_000 });
    const rows = whole.entries.map((entry) => [entry.key, entry.uploadedAt ?? null, entry.noteId ?? null]).sort((a, b) => a[0].localeCompare(b[0]));
    assert.deepEqual(rows, [["notes/new.md", 2_000, "n2"], ["notes/old.md", 500, null]]);
    const changed = await notes(through(store), s, { do: "tree_changed", since: 1_000, timeout_ms: 25_000 });
    assert.deepEqual(changed.entries.map((entry) => entry.path), ["notes/new.md"]);
  }
});

test("the tree is the store's own grant's: an argument names no other", async () => {
  const mine = treeStore();
  const theirs = treeStore();
  const answer = await doorAction({ name: "tex_notes", arguments: { do: "tree_entries", store: theirs.store, context: "@theirs", workspace: "ws_2" } }, mine.store, session());
  assert.equal(answer.structuredContent.entries.length, 2);
  assert.equal(theirs.asked.length, 0, "the other store was never asked");
  // A timeout past a check-in's is not taken: the control plane client's own wait holds.
  await doorAction({ name: "tex_notes", arguments: { do: "tree_changed", since: 1, timeout_ms: 10 * 60 * 1000 } }, mine.store, session());
  assert.equal(mine.asked.at(-1).options.timeoutMs, undefined);
});
