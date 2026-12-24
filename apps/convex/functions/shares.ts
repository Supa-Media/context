/**
 * Note shares — handing one document to one person who is not a member.
 *
 * The design, and the reasons a share narrows and can never widen, are the
 * module comment of `./lib/shares/mint.ts`, beside `createShare`.
 *
 * Every share function is still registered here, under the same name, kind
 * and validators, because a function's API path derives from this file. Their
 * bodies live in `./lib/shares/`, carrying the comment that sat on their
 * registration — including the ones that call another function in the
 * deployment (`ctx.runQuery`, `ctx.runAction`, `ctx.runMutation`), because the
 * credential-reachability graph in `__tests__/structure/` follows a
 * registered function through its imports into `functions/lib`. The link mint
 * (`mintUnlistedLink`, `mintFolderLink`) is the part still written here.
 */

import { ConvexError, v } from "convex/values";
import { getAuthUserId, requireAuthId } from "./lib/signedIn";
import { keptByObjects, type SharedWithMeItem } from "./lib/shares/sharedWithMeNow";
import { internal } from "../_generated/api";
import { action, internalAction, internalQuery, query } from "../_generated/server";
import type { QueryCtx } from "../_generated/server";
import { internalMutation, mutation } from "./lib/rowWatch/mutations";
import type { ActionCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { notServed } from "./lib/nodes/treeGate";
import {
  checkFolderSharePath,
  checkSharePath,
  pathRejection,
} from "./lib/shares/paths";
import {
  notAuthenticated,
  notLinkableEncrypted,
  notTeamVisible,
  notTeamVisibleFolder,
} from "./lib/shares/errors";
import { mintTeamShare } from "./lib/shares/mint";
import * as mint from "./lib/shares/mint";
import * as linkRow from "./lib/shares/linkRow";
import * as manage from "./lib/shares/manage";
import * as shortLinks from "./lib/shares/shortLinks";
import * as sharedImages from "./lib/shares/images";
import * as gatewayLinks from "./lib/shares/gatewayLinks";
import * as recipients from "./lib/shares/recipients";
import * as previews from "./lib/shares/previews";
import * as readPath from "./lib/shares/readPath";
import * as gatewayOwner from "./lib/shares/gatewayOwner";
import * as grantedRead from "./lib/shares/grantedRead";
import * as entryNote from "./lib/shares/entryNote";
import * as validators from "./lib/shares/validators";

export { MAX_ACTIVE_SHARES } from "./lib/shares/standing";

export const createShare = mutation({
  args: mint.createShareArgs,
  returns: mint.createShareReturns,
  handler: mint.createShareHandler,
});

export const createTeamShare = mutation({
  args: mint.createTeamShareArgs,
  returns: mint.createTeamShareReturns,
  handler: mint.createTeamShareHandler,
});

/**
 * Mint an unlisted link over one note. Owner-only.
 *
 * ## Why this is an action where its two siblings are mutations
 *
 * `createShare` and `createTeamShare` do not check that the note is
 * `team`-visible, deliberately: a creation-time check reads a bucket and its
 * answer goes stale the moment the owner edits `privacy.md`, so the read path
 * re-derives it every time and that is where the security lives. Nothing about
 * that changes here — `shareStillStands` and `readThroughShare` are what
 * enforce it, and `shareAnyone.test.ts` proves a note made private after
 * minting is absent through the link.
 *
 * What changes is what a *stale* answer costs the owner. A personal share over
 * a note that is not team-visible fails in front of one named person who can
 * say so. An unlisted link is pasted into a channel, and a link that silently
 * resolves to "not available" for everybody who opens it is indistinguishable,
 * from the owner's side, from having published something. So this one refuses
 * at creation as a courtesy to the person pressing the button — and the module
 * comment's rule holds exactly as written: it must never become the thing the
 * read path relies on. Sabotage this check and the read tests still pass.
 *
 * It reuses `runFileOperation`, which is the single credential barrier
 * `readThroughShare` already goes through. A second barrier for "the share
 * mint needs its own" is precisely how an enumeration becomes an amnesty, and
 * `CREDENTIAL_BARRIERS` holds one member for that reason.
 */
export const createLinkShare = action({
  args: validators.createLinkShareArgs,
  returns: validators.createLinkShareReturns,
  handler: async (ctx, args): Promise<{ token: string; title: string | null }> => {
    // An action has no `db`, so `requireAuthId` is unavailable here; the
    // clearance below is what refuses, and it refuses an absent caller for the
    // same reason it refuses an editor.
    const userId = (await getAuthUserId(ctx)) as Id<"users"> | null;
    if (userId === null) throw notAuthenticated();
    // Owner clearance before a single byte of the customer's bucket is spent:
    // an editor must not be able to make us issue a LIST or a GET, and the
    // refusal they get must not depend on what the note turned out to be.
    await ctx.runQuery(internal.functions.files.authorizeFileRole, {
      actorUserId: userId,
      workspaceId: args.workspaceId,
      minimum: "owner",
    });
    return await mintUnlistedLink(ctx, { ...args, actorUserId: userId });
  },
});

/**
 * The body of `createLinkShare`, with the acting identity passed in.
 *
 * `mintTeamShare`'s split, applied to the other mint: the public action above
 * resolves a browser session and clears `owner`, the gateway's route resolves
 * an access token to a grant that already had to be an owner's, and both
 * arrive here having proved the same thing. What is below — the courtesy
 * visibility check, the encryption refusal, the folder probe, the one
 * credential barrier — is written once.
 *
 * `actorUserId` is passed in rather than read, which is what makes it safe to
 * share: an identity a function is *given* is one its caller had to establish.
 */
async function mintUnlistedLink(
  ctx: ActionCtx,
  args: {
    workspaceId: Id<"workspaces">;
    path: string;
    kind?: "note" | "folder";
    titleInPreview?: boolean;
    mode?: "read" | "collect";
    collectCap?: number;
    actorUserId: Id<"users">;
  },
): Promise<{ token: string; title: string | null }> {
  {
    const userId = args.actorUserId;

    /*
      AN UNSTATED KIND IS RESOLVED FROM THE LIVE ROW, NOT DEFAULTED TO `note`.

      Two console callers re-mint a link without thinking about what it points
      at: pressing Copy link, and toggling whether the card shows the name.
      Both call this with a path and nothing else. Defaulting them to `note`
      made a folder link answer "Only a note can be shared" — and, one refactor
      further in, would have re-stamped a live folder share to `note` while
      keeping its token, which breaks every link already sent and reports
      nothing.

      So "supersede this share" preserves what the share points at. It cannot
      *create* a folder share by accident: a path with no live row still
      resolves to `note`, and `checkSharePath` still refuses a folder. Minting
      one over a folder for the first time still means saying so.
    */
    const kind =
      args.kind ??
      (await ctx.runQuery(internal.functions.shares.linkShareKind, {
        workspaceId: args.workspaceId,
        path: args.path,
      }));

    /*
      A COLLECT LINK IS OVER A NOTE, AND THE OWNER IS TOLD AT THE MINT.

      `collect.ts` refuses a folder row anyway — that is the enforcement, and
      it stays there because it is what an already-written row is judged by.
      This is the second half of the same rule said at the moment an owner
      asks for it, so the answer is "a folder cannot collect" rather than a
      link that looks minted and refuses every stranger who opens it.

      The `kind` read above is what makes this correct on a re-mint: a press of
      Copy link on a live folder link passes no mode at all and is untouched.
    */
    if (kind === "folder" && args.mode === "collect") {
      throw new ConvexError({
        code: "COLLECT_NEEDS_A_NOTE",
        message: "A link that collects answers points at one note, not a folder.",
      });
    }

    if (kind === "folder") return await mintFolderLink(ctx, args, userId);

    const pathCheck = checkSharePath(args.path);
    if (!pathCheck.ok) throw pathRejection(pathCheck);

    // The courtesy check. `team` scope, not the owner's own `private` — the
    // question is what the link's readers will be able to see, and they read at
    // `team` like every other share. Asked of the tree's rows and rules mirror,
    // never by opening the note (decided by the owner, 2026-10-14). A note the
    // manifest hides and one that is not there answer identically, by design:
    // that is what stops a team-scoped reader enumerating private paths.
    const shareable = await ctx.runQuery(internal.functions.nodes.teamShareable, {
      workspaceId: args.workspaceId,
      path: pathCheck.path,
    });
    if (shareable === null) throw await notServed(ctx, args.workspaceId);
    if (!shareable.visible) throw notTeamVisible();
    /*
      AN UNLISTED LINK IS NOT MINTED OVER AN ENCRYPTED NOTE.

      `docs/decisions/encryption.md`, "Sharing": an unlisted link is the one
      audience with no name and no session, and an encrypted note is one the
      owner was told is stored unreadable. A courtesy, read off the tree's
      facts: `readThroughShare` refuses again, live, which also covers a note
      encrypted after its facts were last read.
    */
    if (shareable.sealed) throw notLinkableEncrypted();

    return await ctx.runMutation(internal.functions.shares.mintLinkShare, {
      workspaceId: args.workspaceId,
      actorUserId: userId,
      path: pathCheck.path,
      // Stated rather than defaulted: `mintLinkShare` requires it, so this
      // branch says the thing it has just proved with a read.
      entryKind: "note",
      ...(args.titleInPreview === undefined
        ? {}
        : { titleInPreview: args.titleInPreview }),
      ...(args.mode === undefined ? {} : { mode: args.mode }),
      ...(args.collectCap === undefined ? {} : { collectCap: args.collectCap }),
    });
  }
}

export const linkShareKind = internalQuery({
  args: linkRow.linkShareKindArgs,
  returns: linkRow.linkShareKindReturns,
  handler: linkRow.linkShareKindHandler,
});

/**
 * Mint a link over a folder, and prove the folder is one first.
 *
 * ## Why the probe is a LIST and not a read
 *
 * The note path's courtesy check reads the note: a link that silently resolves
 * to "not available" for everybody who opens it is indistinguishable, from the
 * owner's side, from having published something. A folder has the same failure
 * and one more — the path may not be a folder at all — so the probe is the
 * listing the reader will actually get, at the scope they will actually get it
 * at.
 *
 * `team` scope, not the owner's `private`: the question is what the link's
 * readers will see. A folder that lists **nothing** at `team` is refused, which
 * covers a private folder, a folder whose every note is held back, a path that
 * is really a note, and a path that is not there — all the ways an owner would
 * otherwise paste a link into a channel and publish an empty room. They are one
 * refusal because at `team` scope they are genuinely indistinguishable, which is
 * the same indistinguishability that stops a member enumerating private paths
 * and is not something to unpick for the owner's convenience.
 *
 * And as with every other check here, it is a **courtesy**: the read path
 * re-derives everything from the live `privacy.md` on every request, because a
 * folder made private after the link was pasted is exactly the case a
 * mint-time check cannot see.
 */
async function mintFolderLink(
  ctx: ActionCtx,
  args: { workspaceId: Id<"workspaces">; path: string; titleInPreview?: boolean },
  userId: Id<"users">,
): Promise<{ token: string; title: string | null }> {
  const pathCheck = checkFolderSharePath(args.path);
  if (!pathCheck.ok) throw pathRejection(pathCheck);

  try {
    const listing = await ctx.runAction(internal.functions.files.runFileOperation, {
      workspaceId: args.workspaceId,
      scope: "team",
      operation: { kind: "list", path: pathCheck.path },
    });
    if (listing.kind !== "listing" || listing.entries.length === 0) {
      throw notTeamVisibleFolder();
    }
  } catch (error) {
    // A folder the manifest hides, a folder that is not there, and a note
    // wearing a folder's argument answer identically at `team` scope. Anything
    // else — an unreachable bucket, a binding that is gone — is passed through,
    // because reporting an outage as "not shared" would have an owner
    // republishing a folder that was never the problem.
    if (error instanceof ConvexError) throw error;
    throw error;
  }

  return await ctx.runMutation(internal.functions.shares.mintLinkShare, {
    workspaceId: args.workspaceId,
    actorUserId: userId,
    path: pathCheck.path,
    entryKind: "folder",
    ...(args.titleInPreview === undefined
      ? {}
      : { titleInPreview: args.titleInPreview }),
  });
}

export const mintLinkShare = internalMutation({
  args: linkRow.mintLinkShareArgs,
  returns: linkRow.mintLinkShareReturns,
  handler: linkRow.mintLinkShareHandler,
});

export const listShares = query({
  args: manage.listSharesArgs,
  returns: manage.listSharesReturns,
  handler: manage.listSharesHandler,
});

export const revokeShare = mutation({
  args: manage.revokeShareArgs,
  returns: manage.revokeShareReturns,
  handler: manage.revokeShareHandler,
});

/* -------------------------------------------------------------------------- */
/* Short links: the same share row, reached by a name somebody can say         */
/* -------------------------------------------------------------------------- */

export const setShareSlug = mutation({
  args: manage.setShareSlugArgs,
  returns: manage.setShareSlugReturns,
  handler: manage.setShareSlugHandler,
});

export const setShareCollecting = mutation({
  args: manage.setShareCollectingArgs,
  returns: manage.setShareCollectingReturns,
  handler: manage.setShareCollectingHandler,
});

export const shortLinkToken = internalQuery({
  args: shortLinks.shortLinkTokenArgs,
  returns: shortLinks.shortLinkTokenReturns,
  handler: shortLinks.shortLinkTokenHandler,
});

/** Read what a short link points at: `readSharedNote`, addressed by name. */
export const readShortLink = action({
  args: validators.readShortLinkArgs,
  returns: validators.readShortLinkReturns,
  handler: readPath.readShortLinkHandler,
});

export const previewForShortLink = query({
  args: shortLinks.previewForShortLinkArgs,
  returns: shortLinks.previewForShortLinkReturns,
  handler: shortLinks.previewForShortLinkHandler,
});

/* -------------------------------------------------------------------------- */
/* The gateway's half: an agent asking for a link, and getting the URL        */
/* -------------------------------------------------------------------------- */

/** Mint a link for an agent, and hand back the URL. INTERNAL. */
export const gatewayCreateLink = internalAction({
  args: validators.gatewayCreateLinkArgs,
  returns: validators.gatewayCreateLinkReturns,
  handler: gatewayOwner.gatewayCreateLinkHandler,
});

/** `mintUnlistedLink` for a cleared gateway caller. INTERNAL. */
export const gatewayMintUnlisted = internalAction({
  args: validators.gatewayMintUnlistedArgs,
  returns: validators.gatewayMintUnlistedReturns,
  handler: async (ctx, args): Promise<{ token: string; title: string | null }> =>
    await mintUnlistedLink(ctx, args),
});

/** `mintTeamShare` for a cleared gateway caller. INTERNAL. */
export const gatewayMintTeam = internalMutation({
  args: validators.gatewayMintTeamArgs,
  returns: validators.gatewayMintTeamReturns,
  handler: async (ctx, args) => await mintTeamShare(ctx, args),
});

export const gatewayNameAndDescribe = internalMutation({
  args: gatewayLinks.gatewayNameAndDescribeArgs,
  returns: gatewayLinks.gatewayNameAndDescribeReturns,
  handler: gatewayLinks.gatewayNameAndDescribeHandler,
});

/** Every live link in this context, for an agent that asked. INTERNAL. */
export const gatewayListLinks = internalQuery({
  args: gatewayOwner.gatewayListLinksArgs,
  returns: gatewayOwner.gatewayListLinksReturns,
  handler: gatewayOwner.gatewayListLinksHandler,
});

/** Take a link back on an agent's say-so. INTERNAL. */
export const gatewayRevokeLink = internalMutation({
  args: gatewayOwner.gatewayRevokeLinkArgs,
  returns: gatewayOwner.gatewayRevokeLinkReturns,
  handler: gatewayOwner.gatewayRevokeLinkHandler,
});

export const resolveShare = query({
  args: recipients.resolveShareArgs,
  returns: recipients.resolveShareReturns,
  handler: recipients.resolveShareHandler,
});

export const listSharedWithMe = query({
  args: recipients.listSharedWithMeArgs,
  returns: recipients.listSharedWithMeReturns,
  handler: recipients.listSharedWithMeHandler,
});

/** The caller's list as `listSharedWithMe` answers it, for `listSharedWithMeNow` to put through the objects. */
export const sharedWithCaller = internalQuery({
  args: recipients.listSharedWithMeArgs,
  returns: recipients.listSharedWithMeReturns,
  handler: recipients.listSharedWithMeHandler,
});

/**
 * The list once, with each grant in a workspace whose object judges its grants (`shares.grants-from-object` on, or the
 * tree copy stopped) asked of that object, so a grant the owner took back there leaves the list at once
 * (`grantsTheObjectKeeps`, SUPA-93 step 2). Shares and every other grant are as the live query has them. The app asks
 * this, not the live query, where the person's own object signals each change (`useSharedWithMe.ts`).
 */
export const listSharedWithMeNow = action({
  args: recipients.listSharedWithMeArgs,
  returns: recipients.listSharedWithMeReturns,
  handler: async (ctx): Promise<SharedWithMeItem[]> => {
    const userId = await requireAuthId(ctx);
    const items: SharedWithMeItem[] = await ctx.runQuery(internal.functions.shares.sharedWithCaller, {});
    return await keptByObjects(ctx, userId, items);
  },
});

/* -------------------------------------------------------------------------- */
/*                              the read path                                 */
/* -------------------------------------------------------------------------- */

export const authorizeShareRead = internalQuery({
  args: recipients.authorizeShareReadArgs,
  returns: recipients.authorizeShareReadReturns,
  handler: recipients.authorizeShareReadHandler,
});

/**
 * Where a share's note is now, from Convex's tree copy. INTERNAL, and read only by `withObjectEntry`
 * (`./lib/shares/objectEntry.ts`) when the object cannot answer: the same `liveEntryOf` the read path used before the
 * `files.share-cards-in-objects` flag, so the fallback is that answer exactly.
 */
export const liveEntry = internalQuery({
  args: { shareId: v.id("noteShares") },
  returns: v.union(v.null(), v.object({ path: v.string(), byId: v.boolean() })),
  handler: async (ctx: QueryCtx, args: { shareId: Id<"noteShares"> }): Promise<{ path: string; byId: boolean } | null> => {
    const share = await ctx.db.get(args.shareId);
    if (share === null) return null;
    return await entryNote.liveEntryOf(ctx.db, share);
  },
});

/** Read a note through a share: see `readSharedNoteHandler` in `./lib/shares/readPath.ts`. */
export const readSharedNote = action({
  args: validators.readSharedNoteArgs,
  returns: validators.readSharedNoteReturns,
  handler: readPath.readSharedNoteHandler,
});

/** A picture the shared note embeds: see `./lib/shares/images.ts`. */
export const readSharedImage = action({
  args: sharedImages.readSharedImageArgs,
  returns: sharedImages.readSharedImageReturns,
  handler: sharedImages.readSharedImageHandler,
});

/* -------------------------------------------------------------------------- */
/*     an outsider's read: what was granted to an account that is not a member */
/* -------------------------------------------------------------------------- */

/** The live decision for one grant, from the caller's guest view of the rows. INTERNAL. */
export const authorizeGrantRead = internalQuery({
  args: grantedRead.authorizeGrantReadArgs,
  returns: grantedRead.authorizeGrantReadReturns,
  handler: grantedRead.authorizeGrantReadHandler,
});

/** Of these paths, the ones the caller's guest view opens. INTERNAL. */
export const visibleGrantedPaths = internalQuery({
  args: grantedRead.visibleGrantedPathsArgs,
  returns: grantedRead.visibleGrantedPathsReturns,
  handler: grantedRead.visibleGrantedPathsHandler,
});

/** Read one note granted to the signed-in caller, who is not a member. See `lib/shares/grantedRead.ts`. */
export const readGrantedNote = action({
  args: grantedRead.readGrantedNoteArgs,
  returns: grantedRead.readGrantedNoteReturns,
  handler: grantedRead.readGrantedNoteHandler,
});

/** The handle an outsider's saves are signed with. INTERNAL. */
export const grantWriter = internalQuery({
  args: grantedRead.grantWriterArgs,
  returns: grantedRead.grantWriterReturns,
  handler: grantedRead.grantWriterHandler,
});

/** Save one note granted to the signed-in caller with edit, who is not a member. See `lib/shares/grantedRead.ts`. */
export const writeGrantedNote = action({
  args: grantedRead.writeGrantedNoteArgs,
  returns: grantedRead.writeGrantedNoteReturns,
  handler: grantedRead.writeGrantedNoteHandler,
});

/** List one folder granted to the signed-in caller, who is not a member. See `lib/shares/grantedRead.ts`. */
export const listGrantedFolder = action({
  args: grantedRead.listGrantedFolderArgs,
  returns: grantedRead.listGrantedFolderReturns,
  handler: grantedRead.listGrantedFolderHandler,
});

/* -------------------------------------------------------------------------- */
/*     a share follows its note by id                                          */
/* -------------------------------------------------------------------------- */

/**
 * Fill `entryNoteId` on shares minted before it existed, a page at a time,
 * until the walk ends. Started by the daily cron. See `lib/shares/entryNote.ts`.
 */
export const stampEntryNoteIds = internalMutation({
  args: entryNote.stampEntryNoteIdsArgs,
  returns: entryNote.stampEntryNoteIdsReturns,
  handler: async (ctx, args) => {
    const result = await entryNote.stampEntryNoteIdsPage(ctx, args);
    if (result.next !== null) {
      await ctx.scheduler.runAfter(0, internal.functions.shares.stampEntryNoteIds, { cursor: result.next });
    }
    return result;
  },
});

export const previewForNote = query({
  args: previews.previewForNoteArgs,
  returns: previews.previewForNoteReturns,
  handler: previews.previewForNoteHandler,
});

export const previewTitleForToken = query({
  args: previews.previewTitleForTokenArgs,
  returns: previews.previewTitleForTokenReturns,
  handler: previews.previewTitleForTokenHandler,
});
