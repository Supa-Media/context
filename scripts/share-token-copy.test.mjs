// The share-token copy as a scripts/ job (follow-up to context#695): only live shares are copied, with the token's
// sha256 and never the token; revoked/expired, no-note-id and odd-shape rows are left out and counted; a dry run
// prints counts only and contacts nothing.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { planCopy, shareObjectRow } from "./share-token-copy.mjs";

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
