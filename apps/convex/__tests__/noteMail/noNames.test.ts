/**
 * Note mail reads no granted names (`functions/noteMail.ts` `NO_NAMES`, `ContextsOptions.withoutNames`): every reach
 * check there compares a row's id and its `homeOnly` / `chatHome` / `askerOwn` marks, never its names, so skipping the
 * names must change no answer. Proved two ways: the fields mail reads are the same with and without the option for
 * every grant here, and `getMailbox`, `markMailRead` and `jobMailboxes` answer the expected values, refusals included:
 * a revoked grant, a person who left the workspace, a workspace the grant does not reach, and a background client.
 *
 * Sabotage (run by hand 2026-12-02): drop the reach check in `ownMailbox` (`if (!reach.some(...)) return null`) and
 * "a person who left the workspace" fails; drop `if (!target) return []` in `jobMailboxes` and "a workspace the
 * grant does not reach" fails.
 */

import { describe, expect, test } from "vitest";
import type { QueryCtx } from "../../_generated/server";
import { hashToken } from "../../functions/lib/crypto";
import { addressable, placesForGrant, resolveLiveGrant, type LiveGrant } from "../../functions/lib/controlPlane/liveGrants";
import { addMember, createWorkspace, gatewayPost } from "../fixtures.helpers";
import { ACCESS_A, ACCESS_B, bodyOf, registerClient, removeMembership, seedConnectedClient, token, twoConnectedTenants } from "../controlPlane/fixtures.helpers";

type T = Awaited<ReturnType<typeof twoConnectedTenants>>["t"];
type Mailbox = { mailboxId: string; workspaceId: string; path: string; name: string; readThrough: string | null };

const BOT_TOKEN = token("mail_background");
const BOT_CLIENT = "context_mail_background";
const NOTE = "1-projects/crew.md";
const LATER = "2031-01-01T00:00:00.000Z";

async function join(t: T, accessToken: string, workspaceId: string, name: string, jobId?: string) {
  return (await bodyOf(await gatewayPost(t, "/gateway/mail/join", { accessToken, workspaceId, path: NOTE, name, ...(jobId ? { jobId } : {}) }))) as { mailbox?: Mailbox; error?: string };
}
async function get(t: T, accessToken: string, mailboxId: string) {
  return ((await bodyOf(await gatewayPost(t, "/gateway/mail/get", { accessToken, mailboxId }))) as { mailbox: Mailbox | null }).mailbox;
}
async function markRead(t: T, accessToken: string, mailboxId: string) {
  await gatewayPost(t, "/gateway/mail/read", { accessToken, mailboxId, readThrough: LATER });
}
async function jobs(t: T, accessToken: string, workspaceId: string) {
  return ((await bodyOf(await gatewayPost(t, "/gateway/mail/jobs", { accessToken, workspaceId, path: NOTE }))) as { mailboxes: Array<{ name: string; own: boolean }> }).mailboxes;
}
async function readThroughOf(t: T, mailboxId: string) {
  return await t.run(async (ctx) => (await ctx.db.query("noteMailboxes").withIndex("by_mailboxId", (q) => q.eq("mailboxId", mailboxId)).unique())?.readThrough);
}

/** Alice is an editor of Bob's shared workspace and holds a group there; she has an AI client and a background client. */
async function world() {
  const w = await twoConnectedTenants();
  const crew = await createWorkspace(w.t, w.bob, "crew-co", { kind: "shared" });
  await addMember(w.t, crew, w.alice, "editor", w.bob);
  await w.t.run(async (ctx) => {
    const groupId = await ctx.db.insert("workspaceGroups", { workspaceId: crew, name: "crew-leads", createdBy: w.bob, createdAt: 1 });
    await ctx.db.insert("workspaceGroupMembers", { groupId, workspaceId: crew, userId: w.alice, addedBy: w.bob, addedAt: 1 });
  });
  await registerClient(w.t, BOT_CLIENT);
  await seedConnectedClient(w.t, { workspaceId: w.aliceWs, userId: w.alice, clientId: BOT_CLIENT, accessToken: BOT_TOKEN });
  return { ...w, crew };
}

/** Every workspace a grant reaches, asked for among all there are. */
const everyPlace = async (ctx: QueryCtx, live: LiveGrant, options: { withoutNames?: true } = {}) =>
  await placesForGrant(ctx, live, (await ctx.db.query("workspaces").collect()).map((row) => String(row._id)), options);

/** The fields of a reach row that note mail reads, as mail reads them. */
async function mailView(t: T, accessToken: string, withoutNames: boolean) {
  return await t.run(async (ctx) => {
    const live = await resolveLiveGrant(ctx, await hashToken(accessToken));
    if (live === null) return null;
    const rows = addressable(await everyPlace(ctx, live, withoutNames ? { withoutNames: true } : {}));
    return rows.map(({ workspaceId, role, kind, homeOnly, chatHome, askerOwn }) => ({ workspaceId, role, kind, homeOnly, chatHome, askerOwn }));
  });
}

describe("note mail reads no names and answers the same", () => {
  test("what mail reads of each grant's reach is the same with the option as without it", async () => {
    const w = await world();
    const names = await w.t.run(async (ctx) => {
      const live = await resolveLiveGrant(ctx, await hashToken(ACCESS_A));
      return (await everyPlace(ctx, live!)).find((row) => row.workspaceId === w.crew)?.grantedNames;
    });
    // Alice holds names in crew-co, so the comparison covers a row whose names are really skipped.
    expect(names).toEqual(expect.arrayContaining(["crew-leads"]));
    for (const accessToken of [ACCESS_A, ACCESS_B, BOT_TOKEN]) {
      const full = await mailView(w.t, accessToken, false);
      expect(full?.length).toBeGreaterThan(0);
      expect(await mailView(w.t, accessToken, true)).toEqual(full);
    }
  });

  test("a mailbox in a joined shared workspace: get, mark read and jobs answer as before", async () => {
    const w = await world();
    const { mailbox } = await join(w.t, ACCESS_A, w.crew, "builder", "job_0000000042");
    expect(mailbox).toMatchObject({ workspaceId: w.crew, path: NOTE, name: "builder" });
    expect(await get(w.t, ACCESS_A, mailbox!.mailboxId)).toEqual(mailbox);
    await markRead(w.t, ACCESS_A, mailbox!.mailboxId);
    expect(await readThroughOf(w.t, mailbox!.mailboxId)).toBe(LATER);
    expect((await get(w.t, ACCESS_A, mailbox!.mailboxId))?.readThrough).toBe(LATER);
    expect(await jobs(w.t, ACCESS_A, w.crew)).toMatchObject([{ name: "builder", own: true }]);
    // Bob owns crew-co: he sees the job, not as his own, and cannot use Alice's mailbox.
    expect(await jobs(w.t, ACCESS_B, w.crew)).toMatchObject([{ name: "builder", own: false }]);
    expect(await get(w.t, ACCESS_B, mailbox!.mailboxId)).toBeNull();
  });

  test("a revoked grant is refused everywhere", async () => {
    const w = await world();
    const { mailbox } = await join(w.t, ACCESS_A, w.crew, "builder", "job_0000000043");
    const before = await readThroughOf(w.t, mailbox!.mailboxId);
    await w.t.run((ctx) => ctx.db.patch(w.grantA, { status: "revoked" }));
    expect(await get(w.t, ACCESS_A, mailbox!.mailboxId)).toBeNull();
    await markRead(w.t, ACCESS_A, mailbox!.mailboxId);
    expect(await readThroughOf(w.t, mailbox!.mailboxId)).toBe(before);
    expect(await jobs(w.t, ACCESS_A, w.crew)).toEqual([]);
    expect(await join(w.t, ACCESS_A, w.crew, "other")).toEqual({ error: "refused" });
  });

  test("a person who left the workspace is refused its mailbox there on the next call", async () => {
    const w = await world();
    const { mailbox } = await join(w.t, ACCESS_A, w.crew, "builder", "job_0000000044");
    const before = await readThroughOf(w.t, mailbox!.mailboxId);
    await removeMembership(w.t, w.crew, w.alice);
    expect(await get(w.t, ACCESS_A, mailbox!.mailboxId)).toBeNull();
    await markRead(w.t, ACCESS_A, mailbox!.mailboxId);
    expect(await readThroughOf(w.t, mailbox!.mailboxId)).toBe(before);
    expect(await jobs(w.t, ACCESS_A, w.crew)).toEqual([]);
    // Her own workspace still answers.
    expect((await join(w.t, ACCESS_A, w.aliceWs, "builder")).mailbox).toBeDefined();
  });

  test("a workspace the grant does not reach answers nothing", async () => {
    const w = await world();
    const { mailbox } = await join(w.t, ACCESS_B, w.bobWs, "lead", "job_0000000045");
    expect(mailbox).toBeDefined();
    expect(await jobs(w.t, ACCESS_A, w.bobWs)).toEqual([]);
    expect(await join(w.t, ACCESS_A, w.bobWs, "lead2")).toEqual({ error: "refused" });
    expect(await get(w.t, ACCESS_A, mailbox!.mailboxId)).toBeNull();
    const before = await readThroughOf(w.t, mailbox!.mailboxId);
    await markRead(w.t, ACCESS_A, mailbox!.mailboxId);
    expect(await readThroughOf(w.t, mailbox!.mailboxId)).toBe(before);
  });

  test("a background client's grant reaches what its person reaches, and no further", async () => {
    const w = await world();
    const { mailbox } = await join(w.t, BOT_TOKEN, w.crew, "helper");
    expect(mailbox).toMatchObject({ workspaceId: w.crew, name: "helper" });
    expect(await get(w.t, BOT_TOKEN, mailbox!.mailboxId)).toEqual(mailbox);
    await markRead(w.t, BOT_TOKEN, mailbox!.mailboxId);
    expect(await readThroughOf(w.t, mailbox!.mailboxId)).toBe(LATER);
    expect(await join(w.t, BOT_TOKEN, w.bobWs, "helper")).toEqual({ error: "refused" });
    expect(await jobs(w.t, BOT_TOKEN, w.bobWs)).toEqual([]);
    // Another grant of the same person cannot use it.
    expect(await get(w.t, ACCESS_A, mailbox!.mailboxId)).toBeNull();
    await removeMembership(w.t, w.crew, w.alice);
    expect(await get(w.t, BOT_TOKEN, mailbox!.mailboxId)).toBeNull();
  });
});

describe("jobMailboxes on a note nobody joined", () => {
  test("answers empty for any token, a live one or none, and for an id that is not a workspace's", async () => {
    const w = await world();
    const crew = await w.t.run(async (ctx) => (await ctx.db.query("workspaces").collect()).find((row) => row.slug === "crew-co")!._id);
    expect(await jobs(w.t, ACCESS_A, crew)).toEqual([]);
    expect(await jobs(w.t, token("nobody_at_all"), crew)).toEqual([]);
    expect(await jobs(w.t, ACCESS_A, "not-a-workspace")).toEqual([]);
  });
});
