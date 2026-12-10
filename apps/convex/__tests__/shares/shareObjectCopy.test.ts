/**
 * The share copy into workspace objects (`lib/shares/objectCopy.ts`, `functions/shareObjectCopy.ts`;
 * projects/off-convex/share-tokens-out.md, step 2): only a live share is copied, with the sha256 of its token and
 * never the token; a revoked or expired share is left out, so a revoke reaches the object as the row's absence; a row
 * with no note id is left out and counted (Convex keeps answering its link).
 *
 * Sabotage (temporary local edits, reverted): copying `token` into the row fails "never the token"; dropping the
 * `isLive` check fails "revoked and expired"; defaulting a missing note id to "" fails "no note id".
 */
import { describe, expect, it } from "vitest";
import { shareObjectRow } from "../../functions/lib/shares/objectCopy";
import { rowsOf } from "../../functions/shareObjectCopy";
import { hashToken } from "../../functions/lib/crypto";

// Fake ids and a fake token only.
const TOKEN = "ab".repeat(32);
const share = (fields: Record<string, unknown> = {}) =>
  ({
    _id: "share1",
    _creationTime: 1,
    workspaceId: "ws1",
    entryPath: "plans/q1.md",
    entryNoteId: "0199b000-0000-7000-8000-000000000001",
    recipientKind: "name",
    recipient: "lk",
    recipientHeldSince: 40,
    createdBy: "user1",
    token: TOKEN,
    status: "active",
    titleInPreview: true,
    createdAt: 5,
    ...fields,
  }) as never;

describe("shareObjectRow", () => {
  it("carries the token's sha256, never the token", async () => {
    const answer = await shareObjectRow(share(), 100);
    expect("row" in answer).toBe(true);
    if (!("row" in answer)) return;
    expect(answer.row.tokenHash).toBe(await hashToken(TOKEN));
    expect(answer.row.format).toBe("legacy");
    expect(JSON.stringify(answer.row)).not.toContain(TOKEN);
    expect(answer.row).toMatchObject({ shareId: "share1", entryKind: "note", recipientKind: "name", recipient: "lk", recipientHeldSince: 40, sharedBy: "user1", createdAt: 5, expiresAt: null });
  });

  it("leaves out revoked and expired shares", async () => {
    expect(await shareObjectRow(share({ status: "revoked" }), 100)).toEqual({ skipped: "not_live" });
    expect(await shareObjectRow(share({ expiresAt: 50 }), 100)).toEqual({ skipped: "not_live" });
  });

  it("leaves out a share with no note id, and a token of another shape", async () => {
    expect(await shareObjectRow(share({ entryNoteId: undefined }), 100)).toEqual({ skipped: "no_note_id" });
    expect(await shareObjectRow(share({ token: "not-a-token" }), 100)).toEqual({ skipped: "token_shape" });
  });

  it("names nobody for a members or anyone link", async () => {
    const answer = await shareObjectRow(share({ recipientKind: "anyone", recipient: "" }), 100);
    expect("row" in answer && answer.row.recipient).toBe("");
  });
});

describe("rowsOf", () => {
  it("counts what it left out by reason", async () => {
    const { rows, skipped } = await rowsOf([share(), share({ _id: "s2", status: "revoked" }), share({ _id: "s3", entryNoteId: undefined })] as never, 100);
    expect(rows.map((row) => row.shareId)).toEqual(["share1"]);
    expect(skipped).toEqual({ not_live: 1, no_note_id: 1 });
  });
});
