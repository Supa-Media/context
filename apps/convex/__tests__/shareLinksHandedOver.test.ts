/**
 * Share links given to the workspace's object (SUPA-93; `functions/lib/shares/handOver.ts`,
 * `docs/decisions/privacy-and-sharing/share-links-in-objects.md`): what the accounts' side hands over, once, what it
 * refuses from then on, and the three things it still answers about a link. What the object does with them is
 * `apps/mcp/test/shareTokensInObjects.test.mjs`.
 *
 * Sabotage, each confirmed to fail a case here: leave the rows `active` (a link lives in two places); send the token;
 * drop `refuseOnceMoved` from a mint; name a blocked or replaced person; give a revoked token a home; drop the
 * `changedAt` check in `linkHistory.ts`; leave an ended link's row `moved`.
 */

import { revokeSharesAddressedTo } from "../functions/lib/account/addressedTo";
import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { hashToken } from "../functions/lib/crypto";
import { addMember, asUser, captureError, createUser, createWorkspace, errorCode, gatewayPost, responseFingerprint, seedGrant, setupTest, type TestConvex } from "./fixtures.helpers";

async function world() {
  const t = setupTest();
  const owner = await createUser(t, "links-owner@example.invalid");
  const friend = await createUser(t, "links-friend@example.invalid");
  await createWorkspace(t, friend, "noor");
  const workspaceId = await createWorkspace(t, owner, "studio", { kind: "shared" });
  let at = 1_000;
  const row = async (fields: Partial<Doc<"noteShares">>) => {
    at += 1;
    return await t.run((ctx) =>
      ctx.db.insert("noteShares", { workspaceId, entryPath: `plans/${at}.md`, recipientKind: "anyone", recipient: "", createdBy: owner, token: `token-${at}`, status: "active", titleInPreview: true, createdAt: at, ...fields }),
    );
  };
  const list = async (body: object, secret?: null) => await gatewayPost(t, "/gateway/links/list", body, secret === undefined ? {} : { secret });
  const handOver = async () => ((await (await list({ workspaceId })).json()) as { links: Record<string, unknown>[] }).links;
  const status = async (id: Id<"noteShares">) => (await t.run((ctx) => ctx.db.get(id)))?.status;
  return { t, owner, friend, workspaceId, row, list, handOver, status };
}

const mirror = async (t: TestConvex, workspaceId: Id<"workspaces">, change: object) => {
  const response = await gatewayPost(t, "/gateway/access/mirror", { workspaceId, change: { op: "share_link", ...change } });
  return { status: response.status, body: await response.json() };
};
const history = (t: TestConvex) => t.run(async (ctx) => (await ctx.db.query("auditEvents").collect()).filter((line) => line.action.startsWith("share.")));

describe("the hand-over", () => {
  test("gives every live link once, without its token, and ends it here", async () => {
    const w = await world();
    const kept = await w.row({ slug: "intake", mode: "collect", collectCount: 3, collectCap: 9, previewTitle: "Intake", entryNoteId: "n-1" });
    await w.row({ expiresAt: 5 });
    const revoked = await w.row({ status: "revoked", revokedAt: 5 });
    await w.row({ recipientKind: "members", entryKind: "folder", entryPath: "plans" });

    const first = await w.handOver();
    expect(first).toHaveLength(2);
    expect(first[0]).toMatchObject({ legacyHash: await hashToken("token-1001"), entryId: "n-1", audience: "anyone", slug: "intake", collect: true, collected: 3, cap: 9, title: "Intake", sharedBy: w.owner, person: null });
    expect(first[1]).toMatchObject({ audience: "members", entryKind: "folder", entryPath: "plans", entryId: null, collect: null });
    expect(JSON.stringify(first)).not.toContain("token-");
    expect(await w.status(kept)).toBe("moved");
    expect(await w.status(revoked)).toBe("revoked");
    expect(await w.handOver(), "an answer lost on the way is given again").toEqual(first);
  });

  test("names who a person's link opened for, and nobody where it opened for nobody", async () => {
    const w = await world();
    const to = async (recipientKind: "name" | "email", recipient: string, more: object = {}) => await w.row({ recipientKind, recipient, ...more });
    await to("name", "noor");
    await to("email", "someone-new@example.invalid");
    await to("name", "nobody-has-this");
    await to("name", "noor", { recipientHeldSince: 7 });
    expect((await w.handOver()).map(({ person, recipient }) => [person, recipient])).toEqual([
      [{ kind: "user", id: w.friend }, "@noor"],
      [{ kind: "email", id: "someone-new@example.invalid" }, "someone-new@example.invalid"],
      [null, "@nobody-has-this"],
      [null, "@noor"],
    ]);

    await w.t.run((ctx) => ctx.db.insert("userBlocks", { blockerId: w.friend, blockedId: w.owner, createdAt: 1 } as never));
    expect((await w.handOver())[0].person, "blocked since").toBeNull();
  });

  test("is the gateway's alone, and a workspace that is none has none", async () => {
    const w = await world();
    const kept = await w.row({});
    expect((await w.list({ workspaceId: w.workspaceId }, null)).status).toBe(401);
    expect(await w.status(kept)).toBe("active");
    for (const workspaceId of ["none", w.owner]) expect(await (await w.list({ workspaceId })).json()).toEqual({ links: [] });
  });

  test("no link is made here afterwards, one for a workspace that had none included", async () => {
    const w = await world();
    const named = { path: "plans/a.md", recipient: "@noor" };
    const other = await createWorkspace(w.t, w.owner, "other", { kind: "shared" });
    await w.handOver();
    expect(errorCode(await captureError(() => asUser(w.t, w.owner).mutation(api.functions.shares.createShare, { workspaceId: w.workspaceId, ...named })))).toBe("APP_TOO_OLD");
    expect(errorCode(await captureError(() => asUser(w.t, w.owner).mutation(api.functions.shares.createTeamShare, { workspaceId: w.workspaceId, path: "plans/a.md" })))).toBe("APP_TOO_OLD");
    expect(errorCode(await captureError(() => w.t.mutation(internal.functions.shares.mintLinkShare, { workspaceId: w.workspaceId, actorUserId: w.owner, path: "plans/a.md", entryKind: "note" })))).toBe("APP_TOO_OLD");
    await asUser(w.t, w.owner).mutation(api.functions.shares.createShare, { workspaceId: other, ...named });
  });
});

describe("what is still answered about a link", () => {
  test("whose an older link is, by its token, until it is revoked; and whose a handle is, one that is nobody's alike", async () => {
    const w = await world();
    await w.row({ token: "sent-before" });
    await w.row({ token: "taken-back", status: "revoked" });
    await w.handOver();
    const home = async (ask: object) => ((await (await w.list({ home: ask })).json()) as { home: unknown }).home;
    expect(await home({ token: "sent-before" })).toEqual({ workspaceId: w.workspaceId, slug: null, website: null });
    for (const token of ["taken-back", "never-made"]) expect(await home({ token })).toEqual({ workspaceId: null, slug: null, website: null });
    expect(await home({ handle: "studio", slug: "Intake" })).toEqual({ workspaceId: w.workspaceId, slug: "intake", website: null });
    expect(await home({ handle: "nobody-here", slug: "intake" })).toMatchObject({ workspaceId: null });
    expect((await w.list({ home: { handle: "studio" } }, null)).status).toBe(401);
  });

  test("a reader's confirmed addresses, by their own access token", async () => {
    const w = await world();
    const grantId = await seedGrant(w.t, w.workspaceId, w.owner, "console", await hashToken("refresh"), Date.now() + 60_000);
    await w.t.run((ctx) => ctx.db.insert("oauthClients", { clientId: "console", clientName: "Console", redirectUris: [], hashedClientSecret: null, createdAt: 1 }));
    await w.t.run(async (ctx) => await ctx.db.patch(grantId, { hashedAccessToken: await hashToken("access"), scopes: ["context:read"] }));
    const emails = async (reader: string) => ((await (await w.list({ reader })).json()) as { emails: string[] }).emails;
    expect(await emails("access")).toEqual(["links-owner@example.invalid"]);
    expect(await emails("made-up")).toEqual([]);
    await w.t.run(async (ctx) => await ctx.db.patch(w.owner, { emailVerificationTime: undefined }));
    expect(await emails("access"), "one never confirmed is not theirs").toEqual([]);
    expect(await responseFingerprint(await w.list({ reader: "access" }, null))).toBe(await responseFingerprint(await w.list({ reader: "made-up" }, null)));
  });
});

describe("after they moved", () => {
  const change = { did: "made", at: 50, path: "plans/q1.md", audience: "anyone", entryKind: "note", collect: true, madeAt: 40 };

  test("a change the object made is one line of the workspace's history, however often it is sent", async () => {
    const w = await world();
    const by = w.owner;
    expect((await mirror(w.t, w.workspaceId, { ...change, by })).body).toEqual({ applied: true });
    expect((await mirror(w.t, w.workspaceId, { ...change, by })).body).toEqual({ applied: false });
    await mirror(w.t, w.workspaceId, { ...change, by, did: "named", at: 51, slug: "q1" });
    await mirror(w.t, w.workspaceId, { ...change, by, did: "ended", at: 52 });
    expect((await history(w.t)).map(({ action, paths, actorUserId, details }) => [action, paths, actorUserId, details?.slug ?? null])).toEqual([
      ["share.link.created", ["plans/q1.md"], w.owner, null],
      ["share.slug.claimed", ["plans/q1.md"], w.owner, "q1"],
      ["share.revoked", ["plans/q1.md"], w.owner, null],
    ]);
    expect((await mirror(w.t, w.workspaceId, { ...change, by, did: "widened" })).status).not.toBe(200);
  });

  test("a link made for somebody stays under what was shared with them until its object says it ended", async () => {
    const w = await world();
    const sent = await w.row({ recipientKind: "name", recipient: "noor", token: "for-friend", createdAt: 77, entryPath: "plans/q1.md" });
    const beside = await w.row({ recipientKind: "name", recipient: "noor", token: "beside", createdAt: 77, entryPath: "plans/q2.md" });
    await addMember(w.t, w.workspaceId, await createUser(w.t, "another@example.invalid"), "member");
    await w.handOver();
    const shared = async () => (await asUser(w.t, w.friend).query(api.functions.shares.listSharedWithMe, {})).map((item) => (item as { entryPath?: string }).entryPath).sort();
    expect(await shared()).toEqual(["plans/q1.md", "plans/q2.md"]);
    await mirror(w.t, w.workspaceId, { ...change, by: w.owner, did: "ended", audience: "named", collect: false, madeAt: 77, recipient: "@noor", legacyHash: await hashToken("for-friend") });
    expect(await shared()).toEqual(["plans/q2.md"]);
    expect([await w.status(sent), await w.status(beside)]).toEqual(["revoked", "moved"]);
    // Whoever takes a name after its holder let it go is listed none of this.
    await w.t.run(async (ctx) => await revokeSharesAddressedTo(ctx, "name", "noor"));
    expect(await shared()).toEqual([]);
  });

  test("nothing here opens a link that moved", async () => {
    const w = await world();
    await w.row({ token: "sent-before", previewTitle: "Plan", slug: "plan" });
    const title = async () => await w.t.query(api.functions.shares.previewTitleForToken, { token: "sent-before" }).catch(() => null);
    const before = await title();
    await w.handOver();
    expect(before).not.toBeNull();
    expect(await title()).not.toEqual(before);
    expect(await w.t.query(internal.functions.shares.authorizeShareRead, { token: "sent-before" } as never).catch(() => null)).toBeNull();
  });
});
