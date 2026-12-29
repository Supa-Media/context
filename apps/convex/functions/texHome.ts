import { getAuthUserId } from "./lib/signedIn";
import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { internalQuery, query, type QueryCtx } from "../_generated/server";
import { mutation } from "./lib/rowWatch/mutations";
import { signalTex } from "./lib/texCheckIn";
import { texNumberFor } from "./lib/previewTexLine";
import { ATTEMPT_TTL_MS } from "./lib/googleConnect/config";
import { currentPhoneOf } from "./lib/emailProof";
import { personalWorkspaceOf } from "./textLinks";

/**
 * What tex.lc's signed-in page and the Gmail-first pages need to know about
 * the signed-in person (Dev2, 2026-10-20): the Tex line to text, whether they
 * have ever texted it (so Open Messages can start them with "hi"), their main
 * email, and the Gmails their personal workspace reads. The person's own
 * facts only; the phone is shown by its last four digits.
 */

/** Gmail addresses the personal workspace reads, oldest connection first. */
export async function connectedGmailsOf(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<string[]> {
  return (await connectedGmailRowsOf(ctx, workspaceId)).map((row) => row.address);
}

/** Whether `phone` has ever reached Tex: a texting link, or a setup Tex started for it. */
export async function hasTextedTex(ctx: QueryCtx, phone: string): Promise<boolean> {
  const link = await ctx.db
    .query("phoneLinks")
    .withIndex("by_phone", (q) => q.eq("phone", phone))
    .first();
  if (link !== null) return true;
  const setup = await ctx.db
    .query("textSetups")
    .withIndex("by_phone", (q) => q.eq("phone", phone))
    .first();
  return setup !== null;
}

const homeValidator = v.union(
  v.null(),
  v.object({
    /** The last four digits of the phone they sign in with, if any. */
    ending: v.union(v.string(), v.null()),
    /** Tex's number, for a person with a phone, where Tex runs. */
    line: v.union(v.string(), v.null()),
    /** True until that phone first texts Tex. */
    firstText: v.boolean(),
    mainEmail: v.union(v.string(), v.null()),
    /** Their personal workspace, which a Gmail connects to. */
    workspaceId: v.union(v.id("workspaces"), v.null()),
    gmails: v.array(v.string()),
  }),
);

export const mine = query({
  args: {},
  returns: homeValidator,
  handler: async (ctx) => {
    const userId = (await getAuthUserId(ctx)) as Id<"users"> | null;
    if (userId === null) return null;
    const user = await ctx.db.get(userId);
    if (user === null) return null;
    const phone = await currentPhoneOf(ctx, user);
    const texNumber = texNumberFor();
    const workspaceId = await personalWorkspaceOf(ctx, userId);
    return {
      ending: phone === null ? null : phone.slice(-4),
      line: phone === null ? null : texNumber,
      firstText: phone === null ? true : !(await hasTextedTex(ctx, phone)),
      mainEmail: user.email?.toLowerCase() ?? null,
      workspaceId,
      gmails: workspaceId === null ? [] : await connectedGmailsOf(ctx, workspaceId),
    };
  },
});

/** Each connected Gmail, oldest first, with when it connected. */
async function connectedGmailRowsOf(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<{ address: string; at: number }[]> {
  const rows = await ctx.db
    .query("googleConnections")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .take(50);
  return rows
    .filter((row) => row.disconnectedAt === undefined && row.gmail !== undefined)
    .map((row) => ({ address: row.address.toLowerCase(), at: row.createdAt }));
}

/**
 * The Gmail page's taps (Tex onboarding, req 6): `adding` when the person presses Connect or Add another, `done`
 * when they press "I'm done". Stamped on their own phone links, so Tex hears them by phone; somebody with no phone
 * linked to Tex has nobody to tell, and nothing is written.
 */
export const gmailStep = mutation({
  args: { step: v.union(v.literal("adding"), v.literal("done")) },
  returns: v.null(),
  handler: async (ctx, { step }) => {
    const userId = (await getAuthUserId(ctx)) as Id<"users"> | null;
    if (userId === null) return null;
    const links = await ctx.db
      .query("phoneLinks")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(10);
    const now = Date.now();
    for (const link of links) await ctx.db.patch(link._id, step === "done" ? { gmailDoneAt: now } : { gmailAddingAt: now });
    if (step === "done" && links.length) await signalTex(ctx, { signal: "gmailConnected", userId, at: now });
    return null;
  },
});

/**
 * For the texting Worker, after it sent the "notes are ready" text: whether
 * the phone's personal workspace reads a Gmail yet, and whether that Gmail is
 * the account's main email. `gone` is a phone nobody links any more.
 *
 * Once one has connected, the signals for "quiet until done" ride along
 * (Sayo, 2026-11-30: signals, not timers): every Gmail connected, when the
 * latest connected, whether a Google sign-in from the Gmail page is still
 * open, and the page's last Connect/Add another and "I'm done" taps. Tex decides when to pick back up; nothing here decides it.
 */
export const gmailFor = internalQuery({
  args: { phone: v.string() },
  returns: v.union(
    v.object({ status: v.literal("waiting") }),
    v.object({ status: v.literal("gone") }),
    v.object({
      status: v.literal("connected"),
      address: v.string(),
      main: v.boolean(),
      addresses: v.array(v.string()),
      lastConnectAt: v.number(),
      addingAt: v.union(v.number(), v.null()),
      connecting: v.boolean(),
      doneAt: v.union(v.number(), v.null()),
    }),
  ),
  handler: async (ctx, { phone }) => {
    const link = await ctx.db
      .query("phoneLinks")
      .withIndex("by_phone", (q) => q.eq("phone", phone))
      .first();
    if (link === null) return { status: "gone" as const };
    const user = await ctx.db.get(link.userId);
    const workspaceId = await personalWorkspaceOf(ctx, link.userId);
    if (user === null || workspaceId === null) return { status: "gone" as const };
    const rows = await connectedGmailRowsOf(ctx, workspaceId);
    const [first] = rows;
    if (first === undefined) return { status: "waiting" as const };
    const lastConnectAt = Math.max(...rows.map((row) => row.at));
    const addingAt = link.gmailAddingAt ?? null;
    return {
      status: "connected" as const,
      address: first.address,
      main: user.email?.toLowerCase() === first.address,
      addresses: rows.map((row) => row.address),
      lastConnectAt,
      addingAt,
      // A Google sign-in pressed after the latest connect, and still inside the attempt's own life: an abandoned one
      // stops counting when its attempt could no longer finish, so it never holds Tex quiet for good.
      connecting: addingAt !== null && addingAt > lastConnectAt && Date.now() - addingAt < ATTEMPT_TTL_MS,
      doneAt: link.gmailDoneAt ?? null,
    };
  },
});
