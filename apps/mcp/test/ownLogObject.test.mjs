/**
 * A team connection's recent activity, from a workspace whose notes live in its object (`idLayout.js` `ownLog`).
 *
 * 2027-01-01: `activity.md` is always private, so the object answers a team reader's lookup of it with nothing. The two
 * readers that filter it line by line for that person (`read_activity`, a replay) took that as "no activity yet".
 *
 * Sabotage, each run and seen to fail here: read it with `store.get` again in either reader; drop `visibleEntries`'s
 * event-time flag; serve `ownLog` for any path `read_note` asks; keep a merged line's count and words; read the log with
 * `store.get` in `recordChange`; drop `known` from either
 * reader's ledger read.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import activity from "../../../packages/shared/src/activity.cjs";
import { recordChange } from "../src/activity/record.js";
import { historyAnswer } from "../src/history/serve.js";
import { workspaceForwarding } from "../src/workspaceStore/forwardingRows.js";
import { SLUG, frontDoorWorld, post, skip } from "./frontDoorWorld.mjs";
import { withBucket } from "./noteWriteWorld.mjs";

const LOG = "0199a000-0000-7000-8000-000000000001";
const at = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const line = (minutes, path, vis) => ({ at: at(minutes), kind: "added", paths: [path], n: 1, vis, by: "@kemi", via: "Claude", note: null });
const LINES = [line(5, "areas/one.md", "team"), line(10, "areas/held.md", "private"), line(15, "secret/two.md", "team")];
const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }], notes: [] };

const world = async (scopes, ledger = []) => {
  const w = await frontDoorWorld({
    clientId: "claude", scopes, backfilled: true, rules: RULES,
    rows: [
      { id: "d-areas", path: "areas", kind: "folder", at: 1 },
      { id: LOG, noteId: LOG, path: "activity.md", kind: "file", at: 2, storageKey: `notes/${LOG}.md`, etag: "e-log" },
    ],
    bodies: [[`notes/${LOG}.md`, activity.renderFile(LINES, "")]],
  });
  // Where moved notes are now. `null`: the object was never told, and the control plane here can't be reached.
  w.object.store.facts ??= {};
  w.object.store.forwarding = workspaceForwarding(w.object.store.sql);
  if (ledger !== null) w.object.store.forwarding.put({ version: 1, entries: ledger });
  return w;
};
const call = async (w, name, args) => {
  const response = await post(w, `/@${SLUG}/mcp`, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  const { result } = await response.json();
  return { text: result?.content?.[0]?.text ?? "", isError: result?.isError === true };
};
const TEAM = ["context:read", "context:write"];

test("a team connection reads the lines it may see, and only those", { skip }, withBucket(async () => {
  const { text } = await call(await world(TEAM), "read_activity", {});
  assert.match(text, /areas\/one\.md/);
  assert.doesNotMatch(text, /held|secret/);
}));

test("its owner still reads every line", { skip }, withBucket(async () => {
  const { text } = await call(await world([...TEAM, "context:private"]), "read_activity", {});
  for (const path of ["areas/one.md", "areas/held.md", "secret/two.md"]) assert.ok(text.includes(path), path);
}));

const many = (n, more) => ({ ...line(5, "areas/1.md", "team"), paths: [1, 2, 3, 4, 5].map((i) => `areas/${i}.md`), n, note: "the last one's words", ...more });

test("a line that counts notes it doesn't name says neither how many nor the last one's words", () => {
  const canSee = () => true;
  const seen = (entry, owner = false) => activity.visibleEntries([entry], { owner, canSee })[0];
  for (const entry of [many(6), many(9, { kind: "remembered" }), many(3, { kind: "remembered" })]) {
    assert.deepEqual([seen(entry).n, seen(entry).note], [5, null]);
    assert.deepEqual(seen(entry, true), entry, "the owner's own record");
  }
  const folderMove = { ...line(5, "areas/old", "team"), kind: "moved", paths: ["areas/old", "areas/new"], n: 12, note: "tidied" };
  for (const entry of [many(5), folderMove, { ...line(5, "areas/1.md", "team"), kind: "remembered", n: 8, note: "eight facts" }]) assert.deepEqual(seen(entry), entry);
});

test("a teammate's change is added to the log it can't open", async () => {
  let text = activity.renderFile(LINES, "");
  const puts = [];
  const store = {
    capabilities: { conditionalWrite: true, conditionalCreate: true },
    get: async () => null,
    ownLog: async () => ({ etag: "e-log", text: async () => text }),
    put: async (key, body, options) => {
      if (key !== "activity.md") return { etag: "x" };
      puts.push(options?.onlyIf);
      if (options?.onlyIf?.etagMatches !== "e-log") return null;
      text = body;
      return { etag: "e-2" };
    },
  };
  await recordChange(store, "create_note", "team", ["areas/three.md"], { team_visible: true, size: 4_000 });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(puts, [{ etagMatches: "e-log" }]);
  assert.ok(text.includes("areas/three.md") && text.includes("areas/one.md"));
});

test("a teammate is asked to try again when nobody can say where a note is now", { skip }, withBucket(async () => {
  const w = await world(TEAM, null);
  const { text, isError } = await call(w, "read_activity", {});
  assert.equal(isError, true, text);
  assert.doesNotMatch(text, /one\.md/);
}));

test("the file itself stays shut to a team connection", { skip }, withBucket(async () => {
  const { text, isError } = await call(await world(TEAM), "read_note", { path: "activity.md" });
  assert.equal(isError, true, text);
  assert.doesNotMatch(text, /one\.md|held|secret/);
}));

test("a teammate's replay has the file's newest lines, filtered the same way", async () => {
  const text = activity.renderFile(LINES, "");
  const log = { etag: "e-log", text: async () => text };
  // As the object answers a team reader: nothing at the name, and the log only through `ownLog`.
  const store = { get: async () => null, list: async () => ({ objects: [], truncated: false }), ownLog: async () => log };
  const session = { scope: "team", actorClientId: "context_console", grantedGroups: new Set() };
  const privacy = { rules: [{ prefix: "areas", vis: "team" }], overrides: new Map() };
  const { history } = await historyAnswer(session, store, privacy, new URLSearchParams({ history_since: String(Date.now() - 3_600_000) }), {});
  assert.deepEqual(history.entries.flatMap((entry) => entry.paths), ["areas/one.md"]);
  // Nobody can say where the notes are now: nothing is shown, and the answer doesn't call itself whole.
  const unserved = { ...store, forwardingLedger: { read: async ({ known } = {}) => { if (known) throw new Error("not served"); return []; }, record: async () => {} } };
  const { history: none } = await historyAnswer(session, unserved, privacy, new URLSearchParams({ history_since: String(Date.now() - 3_600_000) }), {});
  assert.deepEqual([none.entries, none.complete], [[], false]);
});
