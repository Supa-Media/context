import assert from "node:assert/strict";
import test from "node:test";
import { parseSheet } from "../src/sheets/csv.js";
import { toolWriteNote } from "../src/tools/notes/write.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";
import { memoryBucket } from "./linksBucket.mjs";

const path = "projects/concert/lifecycle.csv";
const log = "projects/concert/activity.csv";
const sheet = (work, review, blocker = "") => [
  "id,step,type,assignee,estimate_min:number,state,depends_on,blocked_by,done_when,instructions,evidence",
  `mix,Mix vocals,work,builder,30,${work},,${work === "blocked" ? "Equipment unavailable" : ""},Clear vocals,,projects/concert/mix.md`,
  `listen,Listen,review,@sam,10,${review},mix,${blocker},Clear playback,,projects/concert/listen.md`,
  "",
].join("\n");

async function setup() {
  const { bucket } = memoryBucket();
  const rules = [{ prefix: "projects", vis: "team" }];
  const overrides = new PrivacyOverrides();
  bucket.actor = { workspaceId: "ws_one", name: "@sam", role: "editor", workspaceKind: "shared" };
  bucket.capabilities = { conditionalWrite: true, conditionalCreate: true };
  const store = withPrivacyAuthority(withServedTree(bucket), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }], notes: [] },
    setAccess: async () => ({ ok: true, version: 2 }),
  });
  await bucket.put(path, sheet("active", "pending"));
  const save = async (content, etag = null) => {
    const result = await toolWriteNote(store, "private", rules, overrides, { path, content, expected_etag: etag ?? (await bucket.get(path)).etag });
    assert.ok(!result.isError, result.content[0].text);
  };
  const history = async () => parseSheet(await (await bucket.get(log))?.text() ?? "").rows;
  return { bucket, save, overrides, history };
}

test("one concert keeps its failed review and reopened mix, without inventing elapsed effort", async () => {
  const { save, history } = await setup();
  await save(sheet("done", "active"));
  await save(sheet("done", "active"));
  await save(sheet("ready", "failed", "Clipping"));
  await save(sheet("active", "failed", "Clipping"));
  const rows = await history();
  assert.deepEqual(rows.map(r => r.event).sort(), ["done", "active", "failed", "reopened", "active"].sort());
  assert.equal(new Set(rows.map(r => r.event_id)).size, 5);
  const fail = rows.find(r => r.event === "failed");
  assert.equal(fail.reason, "Clipping");
  assert.equal(rows.find(r => r.event === "reopened").caused_by, fail.event_id);
  assert.equal(rows.at(-1).attempt, "2");
  assert.ok(rows.every(r => r.timestamp && !r.duration_min && !r.run_id));
  assert.equal(rows[0].evidence, "projects/concert/mix.md");
});

test("an activity append rebases on a concurrent edit", async () => {
  const { bucket, save, history } = await setup();
  await save(sheet("waiting", "pending"));
  bucket.beforePut = { key: log, run: async () => {
    const before = await (await bucket.get(log)).text();
    await bucket.put(log, before.trimEnd() + "\npeer,2026-12-28T11:00:00Z,other,waiting,,,,,,,\n");
  } };
  await save(sheet("blocked", "pending"));
  assert.deepEqual((await history()).map(r => r.step_id), ["mix", "other", "mix"]);
});

test("private, unrelated and legacy sheets never leak into the team activity sheet", async () => {
  const { bucket, save, overrides } = await setup();
  overrides.set(path, "private");
  await save(sheet("waiting", "pending"));
  assert.equal(await bucket.get(log), null);
  overrides.delete(path);
  await bucket.put(log, "music,title\n2,Existing\n");
  await save(sheet("blocked", "pending"));
  assert.equal(await (await bucket.get(log)).text(), "music,title\n2,Existing\n");
  await bucket.delete(log);
  await save("id,step,state\nmix,Mix,waiting\n");
  assert.equal(await bucket.get(log), null);
});

test("a later save reopening the only failed review's prerequisite keeps its cause", async () => {
  const { save, history } = await setup();
  await save(sheet("done", "active"));
  await save(sheet("done", "failed", "Clipping"));
  await save(sheet("ready", "failed", "Clipping"));
  const rows = await history();
  assert.equal(rows.at(-1).caused_by, rows.find(r => r.event === "failed").event_id);
});

test("a lost response after the activity put never doubles an event or loses the step", async () => {
  const { bucket, save, history } = await setup();
  const put = bucket.put.bind(bucket);
  let writes = 0;
  bucket.put = async (key, ...args) => {
    const result = await put(key, ...args);
    if (key === log && writes++ === 0) throw new Error("response lost");
    return result;
  };
  await save(sheet("waiting", "pending"));
  assert.equal(writes, 1);
  assert.equal((await history()).length, 1);
});

test("recording a reassignment preserves its destination without copying check bookkeeping", async () => {
  const { save, history } = await setup();
  await save(sheet("active", "pending").replace("@sam", "@sam2").replace("listen.md", "listen.md [check: fails 1]"));
  const [event] = await history();
  assert.equal(event.event, "reassigned");
  assert.equal(event.reason, "@sam → @sam2");
  assert.equal(event.evidence, "projects/concert/listen.md");
});
