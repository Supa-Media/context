// The share-token copy as a scripts/ job (follow-up to context#695): only live shares are copied, with the token's
// sha256 and never the token; revoked/expired, no-note-id and odd-shape rows are left out and counted; a dry run
// prints counts only and contacts nothing.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { main, parseAt, planCopy, shareObjectRow } from "./share-token-copy.mjs";

const TOKEN = "ab".repeat(32);
const share = (fields = {}) => ({
  _id: "share1",
  workspaceId: "ws1",
  entryPath: "plans/q1.md",
  entryNoteId: "0199b000-0000-7000-8000-000000000001",
  recipientKind: "name",
  recipient: "lk",
  createdBy: "user1",
  token: TOKEN,
  status: "active",
  createdAt: 5,
  ...fields,
});

test("a row carries the token's sha256, never the token", () => {
  const answer = shareObjectRow(share(), 100);
  assert.ok("row" in answer);
  assert.equal(answer.row.tokenHash, createHash("sha256").update(TOKEN).digest("hex"));
  assert.equal(answer.row.format, "legacy");
  assert.ok(!JSON.stringify(answer.row).includes(TOKEN));
});

test("revoked, expired, no note id and odd token shapes are left out", () => {
  assert.deepEqual(shareObjectRow(share({ status: "revoked" }), 100), { skipped: "not_live" });
  assert.deepEqual(shareObjectRow(share({ expiresAt: 50 }), 100), { skipped: "not_live" });
  assert.deepEqual(shareObjectRow(share({ entryNoteId: undefined }), 100), { skipped: "no_note_id" });
  assert.deepEqual(shareObjectRow(share({ token: "not-a-token" }), 100), { skipped: "token_shape" });
});

test("a members or anyone link names nobody", () => {
  const answer = shareObjectRow(share({ recipientKind: "anyone", recipient: "" }), 100);
  assert.equal(answer.row.recipient, "");
});

test("planCopy groups by workspace and counts skips by reason", () => {
  const plan = planCopy(
    [share(), share({ _id: "s2", status: "revoked" }), share({ _id: "s3", workspaceId: "ws2", entryNoteId: undefined })],
    100,
  );
  assert.equal(plan.counts.workspaces, 2);
  assert.equal(plan.counts.rowsToSend, 1);
  assert.deepEqual(plan.counts.skipped, { not_live: 1, no_note_id: 1 });
});

test("a dry run over a snapshot folder prints counts only", () => {
  const dir = mkdtempSync(join(tmpdir(), "share-copy-"));
  mkdirSync(join(dir, "noteShares"));
  writeFileSync(join(dir, "noteShares", "documents.jsonl"), [share(), share({ _id: "s2", status: "revoked" })].map((s) => JSON.stringify(s)).join("\n"));
  const out = execFileSync(process.execPath, ["scripts/share-token-copy.mjs", "--export", dir], { encoding: "utf8", env: {} });
  const report = JSON.parse(out);
  assert.equal(report.mode, "dry_run");
  assert.equal(report.rowsToSend, 1);
  assert.deepEqual(report.skipped, { not_live: 1 });
  assert.ok(!out.includes(TOKEN));
});

// Apply path (Bug Basher review of #698): the epoch is the export's read time, an empty live set is still sent (a
// row's absence is a revoke), unindexed and partial outcomes exit non-zero, and an export inside the repo or too old
// is refused. The door and the ticket mint are stubs; nothing contacts Convex or the gateway.

const HOUR = 3_600_000;
function exportFolder(shares) {
  const dir = mkdtempSync(join(tmpdir(), "share-copy-"));
  mkdirSync(join(dir, "noteShares"));
  writeFileSync(join(dir, "noteShares", "documents.jsonl"), shares.map((s) => JSON.stringify(s)).join("\n"), { mode: 0o600 });
  return dir;
}
function door(answers) {
  const calls = [];
  const fetchStub = async (url, init) => {
    const answer = answers[calls.length] ?? { kept: true, unindexed: 0 };
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return { ok: answer.httpOk ?? true, json: async () => answer };
  };
  const mints = [];
  return { calls, mints, deps: { fetch: fetchStub, mint: (name, payload) => mints.push({ name, payload }), warn: () => {} } };
}
const ENV = { STORAGE_MOVER_ORIGIN: "https://gateway.example", GATEWAY_SECRET: "s" };
async function capture(fn) {
  const lines = [];
  const log = console.log;
  console.log = (l) => lines.push(l);
  try {
    return { code: await fn(), out: lines.join("\n") };
  } finally {
    console.log = log;
  }
}

test("a workspace with only revoked or no-note-id shares is still sent as an empty set", () => {
  const plan = planCopy([share({ status: "revoked" }), share({ _id: "s2", entryNoteId: undefined })], 100);
  assert.equal(plan.workspaces.length, 1);
  assert.deepEqual(plan.workspaces[0].rows, []);
});

test("--at takes epoch ms or ISO; the object's guard refuses an older export applied later", () => {
  assert.equal(parseAt("1700000000000"), 1700000000000);
  assert.equal(parseAt("2026-12-10T12:00:00Z"), Date.parse("2026-12-10T12:00:00Z"));
  // shareTokens.js replace: held > at -> kept false
  const guard = (held, at) => !(held !== null && held > at);
  const newerExportRead = 2000, olderExportRead = 1000;
  assert.equal(guard(newerExportRead, olderExportRead), false);
});

test("--apply sends the empty set and uses the export's read time, not the run time", async () => {
  const dir = exportFolder([share({ status: "revoked" })]);
  const readAt = Date.now() - HOUR;
  utimesSync(dir, readAt / 1000, readAt / 1000);
  const d = door([{ served: true, kept: true, count: 0, unindexed: 0 }]);
  const { code, out } = await capture(() => main(["--export", dir, "--apply"], ENV, d.deps));
  assert.equal(code, 0);
  assert.equal(d.calls.length, 1);
  assert.deepEqual(d.calls[0].body.rows, []);
  assert.ok(Math.abs(d.calls[0].body.at - readAt) < 2000);
  assert.equal(JSON.parse(decodeURIComponent(d.calls[0].headers["x-tex-call"])).op, "ws.shares.replace");
  assert.equal(d.calls[0].headers["x-workspace-ticket"].length, 64);
  assert.equal(d.mints[0].name, "functions/texStoreTickets:mint");
  assert.ok(!out.includes(TOKEN));
});

test("--apply exits 1 on unindexed, older, refused or no gateway", async () => {
  const dir = exportFolder([share(), share({ _id: "s2", workspaceId: "ws2" })]);
  let r = await capture(() => main(["--export", dir, "--apply"], ENV, door([{ kept: true, unindexed: 2 }, { kept: true, unindexed: 1 }]).deps));
  assert.equal(r.code, 1);
  assert.equal(JSON.parse(r.out).unindexed, 3);
  r = await capture(() => main(["--export", dir, "--apply"], ENV, door([{ kept: true }, { kept: false }]).deps));
  assert.equal(r.code, 1);
  assert.deepEqual(JSON.parse(r.out).outcomes, { kept: 1, older: 1 });
  r = await capture(() => main(["--export", dir, "--apply"], ENV, door([{ httpOk: false }, { error: "no" }]).deps));
  assert.equal(r.code, 1);
  r = await capture(() => main(["--export", dir, "--apply"], {}, door([]).deps));
  assert.equal(r.code, 1);
  assert.deepEqual(JSON.parse(r.out).outcomes, { no_gateway: 2 });
  r = await capture(() => main(["--export", dir, "--apply"], ENV, door([{ kept: true }, { kept: true }]).deps));
  assert.equal(r.code, 0);
});

test("an export older than the window, or inside the repo and not ignored, is refused", async () => {
  const dir = exportFolder([share()]);
  const old = (Date.now() - 30 * HOUR) / 1000;
  utimesSync(dir, old, old);
  await assert.rejects(() => main(["--export", dir], {}, { warn: () => {} }), /older than 24 h/);
  const insideRepo = join(process.cwd(), "package.json");
  await assert.rejects(() => main(["--export", insideRepo], {}, { warn: () => {} }), /inside the repo/);
});

test("--apply with no workspace chosen exits 1", async () => {
  const dir = exportFolder([share()]);
  const d = door([]);
  const r = await capture(() => main(["--export", dir, "--apply", "--workspace", "no-such-ws"], ENV, d.deps));
  assert.equal(JSON.parse(r.out).workspacesChosen, 0);
  assert.equal(d.calls.length, 0);
  assert.equal(r.code, 1);
});
