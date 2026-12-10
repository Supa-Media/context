/**
 * The second staging test account, the inviter (SUPA-202, Tex Live suite=invite; Grok Bot for Bug Basher's QA,
 * 2026-12-09): its address is deployment config (`TEX_LIVE_INVITER_EMAIL`), it takes a staff-set password kept in
 * 1Password, it is held to its own workspaces with no Google connection, and its invitation is the one a reserved
 * reviewer, Tex's staging test account, may accept (`lib/invitations/join.ts`).
 *
 * Sabotage record (2026-12-09; each applied, the named test seen failing, reverted):
 * 1. `isStagingInviteJoin` not checking who invited: "an invitation from anyone else…" fails.
 * 2. `joinByInvitation` skipping the reserved check entirely: "another reserved reviewer…" fails.
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import type { Id } from "../_generated/dataModel";
import { createWorkspace, setupTest } from "./fixtures.helpers";

const PERSONA = "staging-test@example.test";
const INVITER = "staging-inviter@example.test";

type T = ReturnType<typeof setupTest>;

async function user(t: T, email: string): Promise<Id<"users">> {
  return await t.run(async (ctx) => await ctx.db.insert("users", { email, emailVerificationTime: 1, isActive: true, createdAt: 1 } as never));
}

/** A shared workspace owned by `owner`, and a pending invitation from them to `invitee`'s address. */
async function invitation(t: T, owner: Id<"users">, invitee: string) {
  const workspaceId = await createWorkspace(t, owner, `team-inv-${Math.floor(Math.random() * 1e6)}`, { kind: "shared", displayName: "Team" });
  return await t.run(async (ctx) => {
    const id = await ctx.db.insert("workspaceInvitations", {
      workspaceId,
      inviteeKind: "email",
      invitee,
      role: "member",
      invitedBy: owner,
      token: `tok-${Math.random()}`,
      status: "pending",
      expiresAt: Date.now() + 86_400_000,
      createdAt: Date.now(),
    } as never);
    return (await ctx.db.get(id))!;
  });
}

async function join(t: T, inv: Awaited<ReturnType<typeof invitation>>, userId: Id<"users">) {
  const { joinByInvitation } = await import("../functions/lib/invitations/join");
  return await t.run(async (ctx) => (await joinByInvitation(ctx as never, inv, userId, Date.now())) !== null);
}

describe("the staging inviter account", () => {
  afterEach(() => vi.unstubAllEnvs());

  test("its address comes from TEX_LIVE_INVITER_EMAIL, never a review account's or the staging account's", async () => {
    const { TEX_LIVE_INVITER_FALLBACK_EMAIL, texLiveInviterEmail, YC_REVIEW_EMAIL } = await import("../functions/lib/reviewerPassword");
    expect(texLiveInviterEmail({})).toBe(TEX_LIVE_INVITER_FALLBACK_EMAIL);
    expect(TEX_LIVE_INVITER_FALLBACK_EMAIL.endsWith(".invalid")).toBe(true);
    expect(texLiveInviterEmail({ TEX_LIVE_INVITER_EMAIL: " Staging-Inviter@Example.TEST " })).toBe(INVITER);
    for (const bad of ["", "a@b", YC_REVIEW_EMAIL]) expect(texLiveInviterEmail({ TEX_LIVE_INVITER_EMAIL: bad })).toBe(TEX_LIVE_INVITER_FALLBACK_EMAIL);
    expect(texLiveInviterEmail({ TEX_LIVE_EMAIL: PERSONA, TEX_LIVE_INVITER_EMAIL: PERSONA })).toBe(TEX_LIVE_INVITER_FALLBACK_EMAIL);
  });

  test("takes a password kept in 1Password, is held to its own workspaces, and holds no Google connection", async () => {
    vi.stubEnv("TEX_LIVE_INVITER_EMAIL", INVITER);
    const { passwordAccounts } = await import("../functions/lib/reviewerPassword");
    expect(passwordAccounts()).toContain(INVITER);
    const t = setupTest();
    const { internal } = await import("../_generated/api");
    await expect(t.mutation(internal.functions.reviewerPasswords.set, { email: INVITER })).rejects.toThrow(/1Password/);
    await t.mutation(internal.functions.reviewerPasswords.setFromVault, { email: INVITER, password: "A".repeat(20) });
    const { isReservedReviewer, mayHoldGoogleConnection } = await import("../functions/lib/reviewerAccount");
    const inviter = await t.run(async (ctx) => (await ctx.db.query("users").withIndex("by_email", (q) => q.eq("email", INVITER)).unique())!._id);
    expect(await t.run(async (ctx) => await isReservedReviewer(ctx as never, inviter))).toBe(true);
    expect(await t.run(async (ctx) => await mayHoldGoogleConnection(ctx as never, inviter))).toBe(false);
  });

  test("its invitation is the one the staging test account may accept", async () => {
    vi.stubEnv("TEX_LIVE_EMAIL", PERSONA);
    vi.stubEnv("TEX_LIVE_INVITER_EMAIL", INVITER);
    const t = setupTest();
    const persona = await user(t, PERSONA);
    const inviter = await user(t, INVITER);
    expect(await join(t, await invitation(t, inviter, PERSONA), persona)).toBe(true);
  });

  test("an invitation from anyone else still leaves the staging test account out", async () => {
    vi.stubEnv("TEX_LIVE_EMAIL", PERSONA);
    vi.stubEnv("TEX_LIVE_INVITER_EMAIL", INVITER);
    const t = setupTest();
    const persona = await user(t, PERSONA);
    const stranger = await user(t, "stranger@example.test");
    expect(await join(t, await invitation(t, stranger, PERSONA), persona)).toBe(false);
  });

  test("another reserved reviewer is still left out, even on the inviter's invitation", async () => {
    vi.stubEnv("TEX_LIVE_EMAIL", PERSONA);
    vi.stubEnv("TEX_LIVE_INVITER_EMAIL", INVITER);
    const t = setupTest();
    const { YC_REVIEW_EMAIL } = await import("../functions/lib/reviewerPassword");
    const yc = await user(t, YC_REVIEW_EMAIL);
    const inviter = await user(t, INVITER);
    expect(await join(t, await invitation(t, inviter, YC_REVIEW_EMAIL), yc)).toBe(false);
  });

  test("both staging test accounts are test users, out of active-user, sign-up and scorecard counts", async () => {
    vi.stubEnv("TEX_LIVE_EMAIL", PERSONA);
    vi.stubEnv("TEX_LIVE_INVITER_EMAIL", INVITER);
    const { isTestUser } = await import("../functions/lib/testAccounts");
    expect(isTestUser({ email: PERSONA, phone: undefined })).toBe(true);
    expect(isTestUser({ email: " Staging-Inviter@example.test ", phone: undefined })).toBe(true);
    expect(isTestUser({ email: "someone@example.test", phone: undefined })).toBe(false);
  });
});
