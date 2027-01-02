/**
 * Collect mode: an answer from somebody who will never have an account.
 *
 * ## What this changes, stated plainly
 *
 * Every other write in this product resolves a grant or a session to a person
 * with a handle. This one takes an answer through a URL its owner published,
 * from a stranger. That is what an intake form is, and it is a rule this file
 * changes rather than a surface it adds — so the whole file is the narrowing.
 *
 * ## The chain, in order, and why that order
 *
 * 1. **The challenge verifies**, and refuses when it cannot. See
 *    `lib/turnstile.ts` for why failing closed is the production branch. It
 *    is first so that nothing about an address is said before it.
 * 2. **The address is somebody's.** Which link it is, its workspace's object
 *    says at step 4 (`shareLinkOpens.js` `takeAnswer`).
 * 3. **The context is writable**: it has storage bound. Without it the
 *    refusal is the same as for no link at all. A cancelled context stays
 *    writable (it drops to the free plan's note cap), so the cap, not this
 *    step, is what refuses an answer to a full one.
 * 4. **The link takes answers and has room**: a live `anyone` link over one
 *    **note**, never a folder, which would publish every form beneath it on
 *    the strength of one decision, and under its own cap. One call to the
 *    object, which counts the answer in the same step.
 * 5. Only then the form action, with a **link actor**: the `member` role, so
 *    a form that takes `editor` submissions refuses through a link, and a
 *    name that is the *link* rather than a handle, so nothing it writes is
 *    ever anybody's to edit by name. See `linkStamp`.
 *
 * Cheap refusals first, and the bucket opened last. An unauthenticated caller
 * must not be able to make us spend a GET against a customer's storage — or
 * their Cloudflare quota — by posting garbage at a URL they guessed.
 *
 * ## One refusal shape for everything about the link
 *
 * Unknown token, revoked, expired, a `read` link, a link over a folder, a
 * workspace that is gone: all `LINK_NOT_COLLECTING`, one sentence. A stranger
 * holding a URL must not be able to tell a link that was taken back from one
 * that never existed, which is the same rule the share preview already keeps.
 *
 * What is NOT uniform, deliberately: a challenge that could not run, a cap
 * that is spent, and answers that do not fit the form each say so. Those are
 * facts about *this* submission that the person can act on, and none of them
 * says anything about the context.
 *
 * ## What it does not offer
 *
 * Editing, withdrawing, voting, and reading the answers. "You can only delete
 * what you can see" already decided that: a stranger cannot read the responses
 * file, so their answer is final — and the page says so before they send.
 */

import { v } from "convex/values";
import { ConvexError } from "convex/values";

import { internal } from "../_generated/api";
import { action, internalQuery } from "../_generated/server";
import { normalizePath } from "./lib/fileOps";
import { addressHomeHandler } from "./lib/websites/addresses";
import { consoleWorkspaceClient } from "./lib/workspaceObjects/door";
import { hashToken } from "./lib/crypto";
import { linkStamp } from "./lib/formOps";
import { shortLinkSlugFrom } from "./lib/shareSlug";
import { parseShareToken } from "../../mcp/src/workspaceStore/shareTokens.js";
import { challengeRefusal, verifyHumanChallenge } from "./lib/turnstile";

/** One refusal for everything about the link itself. See the module comment. */
function linkNotCollecting(): ConvexError<{ code: string; message: string }> {
  return new ConvexError({
    code: "LINK_NOT_COLLECTING",
    message: "This link is not taking answers.",
  });
}

function refuse(code: string, message: string): ConvexError<{ code: string; message: string }> {
  return new ConvexError({ code, message });
}

/**
 * Whose link an answer came through, or `null`. INTERNAL.
 *
 * Only the workspace, and how to ask its object for the link: what the link points at, and whether it takes answers at
 * all, is the object's (`ws.sharelinks.take`), never anything the caller supplied. A token made there names its
 * workspace, which is a place to look and no proof: the object answers for the token's hash alone.
 */
export const collectTarget = internalQuery({
  args: {
    token: v.optional(v.string()),
    handle: v.optional(v.string()),
    slug: v.optional(v.string()),
  },
  returns: v.union(
    v.null(),
    v.object({
      workspaceId: v.id("workspaces"),
      handle: v.string(),
      link: v.union(v.object({ tokenHash: v.string() }), v.object({ slug: v.string() })),
    }),
  ),
  handler: async (ctx, args) => {
    let named: string | null | undefined = null;
    let link: { tokenHash: string } | { slug: string } | null = null;
    if (typeof args.token === "string") {
      const parsed = parseShareToken(args.token) as { format: "object"; workspaceId: string } | { format: "legacy" } | null;
      if (parsed === null) return null;
      link = { tokenHash: await hashToken(args.token) };
      named = parsed.format === "object" ? parsed.workspaceId : (await addressHomeHandler(ctx, { token: args.token })).workspaceId;
    } else if (typeof args.handle === "string" && typeof args.slug === "string") {
      const slug = shortLinkSlugFrom(args.slug.toLowerCase());
      if (slug === null) return null;
      link = { slug };
      named = (await addressHomeHandler(ctx, { handle: args.handle })).workspaceId;
    }
    const workspaceId = typeof named === "string" ? ctx.db.normalizeId("workspaces", named) : null;
    const workspace = workspaceId === null ? null : await ctx.db.get(workspaceId);
    if (workspace === null || link === null) return null;
    return { workspaceId: workspace._id, handle: workspace.slug, link };
  },
});

/**
 * Whether this context is still taking writes at all. INTERNAL.
 *
 * Only a context with storage bound takes them. A plan never decides this: a
 * lapse puts a managed context back on the free plan's note cap
 * (`noteCapFor`, enforced by the store every write crosses) and never makes it
 * read-only, so a form answer on a full free context is refused by the cap
 * like any other create, and one on a context with room goes through.
 */
export const collectContextWritable = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const binding = await ctx.db
      .query("storageBindings")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
      .unique();
    return binding !== null;
  },
});

/** What the object says to one answer: its place on the link's allowance, or why there is none (`takeAnswer`). */
type Taken = {
  served: boolean;
  taken?: boolean | null;
  path?: string;
  slug?: string | null;
  near?: { sharedBy: string; collected: number; cap: number } | null;
};

/**
 * Send one answer to a form through a collect link.
 *
 * Public, and reachable with no session at all — which is the point, and why
 * every line above it exists.
 */
export const submitThroughLink = action({
  args: {
    /** The long link's token, or… */
    token: v.optional(v.string()),
    /** …the short link's two halves. */
    handle: v.optional(v.string()),
    slug: v.optional(v.string()),
    /** The form's id, required only when the note carries more than one. */
    formId: v.optional(v.string()),
    values: v.array(v.object({ field: v.string(), value: v.string() })),
    /** The widget's token. Verified, and refused when it cannot be. */
    challenge: v.optional(v.string()),
  },
  returns: v.object({ ok: v.literal(true) }),
  handler: async (ctx, args): Promise<{ ok: true }> => {
    // Before anything is looked up: what a caller without a person at it learns is the same for every address.
    const outcome = await verifyHumanChallenge(args.challenge);
    if (outcome !== "verified") {
      throw refuse("CHALLENGE_REFUSED", challengeRefusal(outcome));
    }

    const target = await ctx.runQuery(internal.functions.collect.collectTarget, {
      ...(args.token === undefined ? {} : { token: args.token }),
      ...(args.handle === undefined ? {} : { handle: args.handle }),
      ...(args.slug === undefined ? {} : { slug: args.slug }),
    });
    // A workspace with no storage answers as one with no such link: a handle alone can be guessed.
    const writable = target !== null && (await ctx.runQuery(internal.functions.collect.collectContextWritable, { workspaceId: target.workspaceId }));
    if (target === null || !writable) throw linkNotCollecting();

    // Counted by the object before anything is written, so two answers landing together can't both take the last place.
    // One that then fails has spent a place, which is the way to err: an owner loses one of hundreds.
    let answer: Taken | null = null;
    try {
      answer = ((await consoleWorkspaceClient(ctx, target.workspaceId, { caller: "collect" })?.shareLinks.take(target.link)) ?? null) as Taken | null;
    } catch {
      // Said below, as for an object that can't say.
    }
    if (answer?.served !== true) throw refuse("TRY_AGAIN", "This form can't take answers right now. Try again in a moment.");
    if (answer.taken === false) {
      throw refuse(
        "COLLECT_CAP_REACHED",
        "This form has taken all the answers it was set up for.",
      );
    }
    const path = answer.taken === true ? normalizePath(answer.path ?? "") : null;
    if (path === null) throw linkNotCollecting();
    // Crossing 80% tells the link's maker once, so a flood that fills the cap is never silent (forms cut A2b).
    // Scheduled, so nothing a stranger posts waits on mail.
    if (answer.near) {
      const { sharedBy, collected, cap } = answer.near;
      await ctx.scheduler.runAfter(0, internal.functions.collectCapAlert.deliver, { workspaceId: target.workspaceId, sharedBy, path, taken: collected, cap });
    }

    /*
      `scope: "team"` — what the link's readers already read at, and the only
      scope a share has ever used. A stranger is not being given a wider view
      of the context than the link itself gives: this opens exactly the note
      the link points at, and `runFormAction` writes only into the response
      file that note's own form block names.
    */
    await ctx.runAction(internal.functions.files.runFileOperation, {
      workspaceId: target.workspaceId,
      scope: "team",
      operation: {
        kind: "form" as const,
        path,
        ...(args.formId === undefined ? {} : { formId: args.formId }),
        // Stamped from the workspace and its LINK, never from an argument. This is the
        // same rule `formActor` follows for a person's username, applied to a
        // caller who has no username at all.
        actorName: linkStamp(target.handle, answer.slug ?? null),
        // The lowest role there is. A form that takes `editor` submissions
        // refuses through a link, which is `roleAtLeast` doing the work rather
        // than a second policy here.
        actorRole: "member" as const,
        action: { kind: "submit" as const, values: args.values },
      },
    });

    // The id is deliberately not returned. It is what `update_submission` and
    // `retract_submission` take, and a stranger holding one could do nothing
    // with it — but handing somebody a handle to a thing they can never act on
    // is an invitation to try, and the page has already told them their answer
    // is final.
    return { ok: true };
  },
});
