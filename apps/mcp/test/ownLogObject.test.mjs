/**
 * A team connection's recent activity, from a workspace whose notes live in its object (`idLayout.js` `ownLog`).
 *
 * 2027-01-01: `activity.md` is always private, so the object answers a team reader's lookup of it with nothing. The two
 * readers that filter it line by line for that person (`read_activity`, a replay) took that as "no activity yet".
 *
 * Sabotage, each run and seen to fail here: read it with `store.get` again in either reader; drop `visibleEntries`'s
 * event-time flag; serve `ownLog` for any path `read_note` asks.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import activity from "../../../packages/shared/src/activity.cjs";
import { historyAnswer } from "../src/history/serve.js";
import { SLUG, frontDoorWorld, post, skip } from "./frontDoorWorld.mjs";
import { withBucket } from "./noteWriteWorld.mjs";

const LOG = "0199a000-0000-7000-8000-000000000001";
const at = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const line = (minutes, path, vis) => ({ at: at(minutes), kind: "added", paths: [path], n: 1, vis, by: "@kemi", via: "Claude", note: null });
const LINES = [line(5, "areas/one.md", "team"), line(10, "areas/held.md", "private"), line(15, "secret/two.md", "team")];
const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }], notes: [] };

const world = async (scopes) =>
  await frontDoorWorld({
    clientId: "claude", scopes, backfilled: true, rules: RULES,
    rows: [
      { id: "d-areas", path: "areas", kind: "folder", at: 1 },
      { id: LOG, noteId: LOG, path: "activity.md", kind: "file", at: 2, storageKey: `notes/${LOG}.md`, etag: "e-log" },
    ],
    bodies: [[`notes/${LOG}.md`, activity.renderFile(LINES, "")]],
  });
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
});
