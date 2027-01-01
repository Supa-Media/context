/**
 * Tex in mail, the texting Worker's half (`docs/decisions/note-mail.md`; Dev, 2026-11-27: "Tex in mail should be the
 * same flow as tex in comments I feel, its own mini tex", and its access "should be the same" as a bot's private
 * connection: everything the person can read).
 *
 * `askTexMail` (`noteMail.ts`) keeps a run waiting when a line reaches a person's own Tex's mailbox. The person's Tex
 * store wakes the texting Worker, which claims the owner's waiting runs here: each gets a texting session for the
 * mailbox's own person, opened by their object as their next text would be (`keepTextsGrantForUser`, so the same checks:
 * linked, not paused, a member who may operate), and the Worker hands it to the gateway's `/tex/mail-run`. The mail is
 * then sent from the same texting grant that joined the mailbox, so Tex answers as the "tex" it already is there.
 *
 * A seat run (an ask to an executive assistant position Tex holds, SUPA-254) is the exception: its session is a bounded
 * token of its own (`lib/controlPlane/seatRunGrants.ts`), one shared workspace at the team tier, and the person's
 * texting token is not touched.
 *
 * Only ids and a path cross here, never a word of the mail.
 */

import { v } from "convex/values";
import { internalMutation } from "./lib/rowWatch/mutations";
import { keepTextsGrantForUser } from "./textLinks";
import { boundSecretFields, type KeptBound, keptBoundValidator } from "./lib/accessHandOff/boundMint";
import { mintSeatRunToken } from "./lib/controlPlane/seatRunGrants";

/** The most runs one claim hands out. */
export const MAX_CLAIMED_TEX_MAIL_RUNS = 3;

/** A claimed run's `token` when it runs under the person's own session. */
export const OWN_SESSION = -1;

export const claimTexMailRuns = internalMutation({
  args: {
    ownerWorkspaceId: v.string(),
    runIds: v.array(v.string()),
    /** One for each seat run. */
    tokens: v.array(v.object(boundSecretFields)),
    /** The person's own session, already open in their object (`lib/accessHandOff/textsMint.ts` `textsAhead`), for every other run. */
    own: v.optional(v.object({ hashedAccessToken: v.string(), hashedRefreshToken: v.string(), expiresAt: v.number() })),
    /** Runs just claimed that nobody was handed, since an object did not keep a seat run's token: due again, and none claimed. */
    giveBack: v.optional(v.array(v.id("texMailRuns"))),
  },
  returns: v.array(
    v.object({ run: v.id("texMailRuns"), token: v.number(), runId: v.string(), workspaceId: v.id("workspaces"), path: v.string(), mailboxId: v.string(), kept: v.optional(keptBoundValidator) }),
  ),
  handler: async (ctx, args) => {
    const owner = ctx.db.normalizeId("workspaces", args.ownerWorkspaceId);
    if (owner === null) return [];
    if (args.giveBack !== undefined) {
      for (const id of args.giveBack) if ((await ctx.db.get(id))?.ownerWorkspaceId === owner) await ctx.db.patch(id, { status: "due" });
      return [];
    }
    const room = Math.min(MAX_CLAIMED_TEX_MAIL_RUNS, args.tokens.length, args.runIds.length);
    const due = await ctx.db
      .query("texMailRuns")
      .withIndex("by_owner_status", (q) => q.eq("ownerWorkspaceId", owner).eq("status", "due"))
      .take(room);
    const out: Array<{ run: typeof due[number]["_id"]; token: number; runId: string; workspaceId: typeof due[number]["workspaceId"]; path: string; mailboxId: string; kept?: KeptBound }> = [];
    let linked: "linked" | "unlinked" | null = null;
    for (const run of due) {
      const index = out.length;
      const token = args.tokens[index]!;
      // Marked first: a run is claimed once, whether or not a session comes of it.
      await ctx.db.patch(run._id, { status: "claimed" });
      // A seat run (SUPA-254) gets a bounded token of its own and never the person's texting token: the person's own
      // grant is left exactly as it was, and the run reads only what the team can open (`seatRunGrants.ts`).
      if (run.seat !== undefined) {
        const minted = await mintSeatRunToken(ctx, run, token);
        if (minted !== null) {
          out.push({ run: run._id, token: index, runId: args.runIds[index]!, workspaceId: run.workspaceId, path: run.path, mailboxId: run.mailboxId, ...minted });
        }
        continue;
      }
      if (args.own === undefined) continue;
      linked ??= await keepTextsGrantForUser(ctx, run.userId, { ...args.own, personalWorkspaceId: owner, via: "mail" });
      if (linked !== "linked") continue;
      out.push({ run: run._id, token: OWN_SESSION, runId: args.runIds[index]!, workspaceId: run.workspaceId, path: run.path, mailboxId: run.mailboxId });
    }
    return out;
  },
});
