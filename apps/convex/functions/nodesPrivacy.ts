/**
 * A workspace's access rules, as the gateway and the console hold them: the tree's rows (`nodes`, `nodeAccess`),
 * rendered for an audience (`lib/nodes/readerRules.ts`). There is no `privacy.md` to read or write.
 *
 * Internal only. The console reaches these through the credential barrier, which wraps the store it opens
 * (`apps/mcp/src/store/privacyAuthority.js`), and the gateway through `/gateway/privacy`, which checks the
 * person's token first.
 */

import { ConvexError, v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { internalQuery, type QueryCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { scaffoldMeetings, monthResult } from "./lib/workspaces/meetingMonths";
import { firstMeetingsFolder } from "./lib/workspaces/firstMeetingsFolder";
import { refreshSnapshot } from "./lib/nodes/accessBackfill";
import { accessVersionOf } from "./lib/nodes/accessRows";
import { privacyEtagAt, readerViewFor, rulesForReaders } from "./lib/nodes/readerRules";
import type { Audience } from "./lib/nodes/rowAccess";
import { INDEX_KEY } from "./lib/scaffold/store";
import { nodeAt } from "./lib/nodes/paths";
import { chatRules } from "./lib/nodes/chatFolders";
import { setupRules } from "./lib/texSetupRead";
import { pinnedContextWorkspace } from "./lib/pinnedContext";
import { objectAccessSet } from "./lib/nodes/accessSet";
import { copyStale } from "./lib/nodes/treeCopyStop";
export { renderedRules } from "./lib/nodes/renderedRules";
import { objectHomeNow } from "./lib/nodes/listing";
import { flagOnForEveryMember } from "./lib/featureFlags";

/**
 * The gateway judges an object-home workspace's privacy from the object's own rules (SUPA-93;
 * `docs/decisions/storage-and-credentials/privacy-from-the-object.md`). Staff first: on for a workspace whose every
 * member has it; `everyone` is every object-home workspace, whatever its size.
 */
export const PRIVACY_FROM_OBJECT_FLAG = "files.privacy-from-object";
/** The most members a workspace may have and still be switched by a `people` (staff) row. */
const PRIVACY_FROM_OBJECT_MAX_MEMBERS = 25;

/**
 * Whether the gateway's binding open may skip rendering the rules here: the gateway says it already holds this
 * reader's rules from the object, the workspace is at `home: object`, and the flag is on for it. Off, the rules are
 * rendered here as before. Nothing about who may see what changes: the object's rules are the ones every request it
 * opens is already judged by (`apps/mcp/src/store/objectBinding.js`).
 */
export async function privacyFromObject(ctx: Pick<QueryCtx, "db">, workspaceId: Id<"workspaces">): Promise<boolean> {
  if (!(await objectHomeNow(ctx.db, workspaceId))) return false;
  return await flagOnForEveryMember(ctx, workspaceId, PRIVACY_FROM_OBJECT_FLAG, {
    maxMembers: PRIVACY_FROM_OBJECT_MAX_MEMBERS,
    everyoneUnbounded: true,
  });
}

const folders = v.array(v.object({ prefix: v.string(), visibility: v.string() }));
const notes = v.array(v.object({ path: v.string(), visibility: v.string() }));
/** Who the rules are rendered for: a member, or a guest (a pin reader, `lib/pinnedReaders.ts`). Member when absent. */
const audienceValidator = v.union(v.literal("member"), v.literal("guest"));
/** The paths a Tex guest chat holds only to view (`lib/nodes/chatFolders.ts`): read, never changed. */
const readOnlyValidator = v.object({ folders: v.array(v.string()), notes: v.array(v.string()) });
const heldValidator = v.object({ etag: v.string(), folders, notes, accessVersion: v.number(), readOnly: v.optional(readOnlyValidator) });

/**
 * The rules as the gateway holds them: rendered from the rows for a member (or a guest), with the rows' version.
 * The rows are read once (`readerViewFor`: the member's mirror for the etag, and the rules for whom they are
 * rendered), and the version once, for both the etag and `accessVersion`.
 */
export async function heldFor(
  ctx: Parameters<typeof rulesForReaders>[0],
  workspaceId: Id<"workspaces">,
  audience: Audience,
  chatNames?: readonly string[],
  setupOnly = false,
) {
  const view = await readerViewFor(ctx, workspaceId, setupOnly ? "member" : chatNames === undefined ? audience : "guest");
  const guest = view.judged;
  // A Tex guest chat holds the guest rules read for it: its rows `team`, the rest `private` (`chatFolders.ts`).
  const chat = setupOnly || chatNames === undefined ? null : chatRules(guest, chatNames);
  // Tex's own read of its setup: a member's rules, narrowed to the setup's folders (`lib/texSetupRead.ts`).
  const rendered = setupOnly ? setupRules(guest) : chat ?? guest;
  const accessVersion = await accessVersionOf(ctx, workspaceId);
  return {
    etag: privacyEtagAt(view.mirror, accessVersion),
    folders: rendered.rules.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis })),
    notes: [...rendered.overrides].map(([path, visibility]) => ({ path, visibility })),
    accessVersion,
    ...(chat !== null ? { readOnly: chat.readOnly } : {}),
  };
}

/** The rules the gateway holds for a workspace, rendered for an audience. */
export const authority = internalQuery({
  args: {
    workspaceId: v.id("workspaces"),
    audience: v.optional(audienceValidator),
    chatNames: v.optional(v.array(v.string())),
    /** Tex's setup read (`lib/texSetupRead.ts`): a member's rules narrowed to the setup's folders. */
    setupOnly: v.optional(v.literal(true)),
    /**
     * Passed only by `/gateway/binding` (SUPA-93): throw for a workspace on its object whose tree copy has
     * stopped (`copyStale`), because the rows are then the stale side and must not be judged by. The route's `.catch` then leaves
     * `privacy` out and the gateway fails closed until the object's own rules serve the request. Absent: unchanged.
     */
    failWhenCopyStopped: v.optional(v.literal(true)),
    /**
     * The gateway holds this reader's rules from the workspace object (`/gateway/binding`'s `privacyFromObject`).
     * Where `privacyFromObject` allows it, or the copy has stopped (the object's rules are then the only current ones),
     * nothing is rendered and the answer is `{fromObject: true}`; otherwise as without it.
     */
    objectJudges: v.optional(v.literal(true)),
  },
  returns: v.union(heldValidator, v.object({ fromObject: v.literal(true) })),
  handler: async (ctx, { workspaceId, audience, chatNames, setupOnly, failWhenCopyStopped, objectJudges }) => {
    if (objectJudges === true && ((await privacyFromObject(ctx, workspaceId)) || (await copyStale(ctx, workspaceId)))) {
      return { fromObject: true as const };
    }
    if (failWhenCopyStopped === true && (await copyStale(ctx, workspaceId))) {
      throw new ConvexError({ code: "COPY_STOPPED" });
    }
    return await heldFor(ctx, workspaceId, audience ?? "member", chatNames, setupOnly === true);
  },
});

/**
 * The access set the rules are rendered from, as the workspace object keeps it (`lib/nodes/accessSet.ts`), sent with
 * the push beside the rules (`lib/rowWatch/drain.ts`). Its own query, as `authority` is per audience: one function
 * that rendered both and read the set would read a big workspace's rows three times under one read limit. The object
 * compares only rules and a set at the same access version.
 */
export const accessSet = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.any(),
  handler: async (ctx, { workspaceId }) => await objectAccessSet(ctx, workspaceId),
});

/** Whether this is the deployment's pinned workspace (`lib/pinnedContext.ts`), the only one a setup read opens. */
export const isPinnedWorkspace = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.boolean(),
  handler: async (ctx, { workspaceId }) => (await pinnedContextWorkspace(ctx))?._id === workspaceId,
});

/** The rules Convex readers judge by (`lib/nodes/readerRules.ts`), as plain values a query can return. */
export const readerRules = internalQuery({
  args: { workspaceId: v.id("workspaces"), audience: v.optional(audienceValidator) },
  returns: v.object({
    rules: v.array(v.object({ prefix: v.string(), vis: v.string() })),
    overrides: v.array(v.object({ path: v.string(), vis: v.string() })),
  }),
  handler: async (ctx, { workspaceId, audience }) => {
    const held = await rulesForReaders(ctx, workspaceId, audience ?? "member");
    return {
      rules: held.rules.map((rule) => ({ prefix: rule.prefix, vis: rule.vis })),
      overrides: [...held.overrides].map(([path, vis]) => ({ path, vis })),
    };
  },
});

/** How many times a new workspace's rows are looked for, and how far apart: rows come with the first tree listing. */
const SCAFFOLD_DEFAULTS_TRIES = 40;
const SCAFFOLD_DEFAULTS_RETRY_MS = 15_000;

/**
 * A new context's folders take the access their scaffold gives them, once its rows exist (scheduled by
 * `lib/scaffold/step.ts`): `team` in a shared context, `private` in a personal one, and a shared context's
 * `index.md` with them. It runs once
 * (`nodeAccessState.scaffoldDerived`), and only on rows no owner has decided (a base of its own, or a grant made
 * by hand), so an owner's write that came first is kept. INTERNAL.
 */
export const scaffoldFolderDefaults = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    kind: v.union(v.literal("personal"), v.literal("shared")),
    folders: v.array(v.string()),
    attempt: v.number(),
    freshLayout: v.optional(v.boolean()),
    meetingMonths: v.optional(v.object({ dryRun: v.boolean(), publish: v.boolean() })),
  },
  returns: v.union(v.null(), monthResult),
  handler: async (ctx, { workspaceId, kind, folders: paths, attempt, freshLayout, meetingMonths }) => {
    if (meetingMonths) return scaffoldMeetings(ctx, workspaceId, meetingMonths.dryRun, meetingMonths.publish);
    const state = await ctx.db
      .query("nodeAccessState")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique();
    if (state?.scaffoldDerived === true && !freshLayout) return null;
    const anyRow = await ctx.db
      .query("nodes")
      .withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId))
      .first();
    if (anyRow === null) {
      if (attempt < SCAFFOLD_DEFAULTS_TRIES) {
        await ctx.scheduler.runAfter(SCAFFOLD_DEFAULTS_RETRY_MS, internal.functions.nodesPrivacy.scaffoldFolderDefaults, {
          workspaceId,
          kind,
          folders: paths,
          attempt: attempt + 1,
          freshLayout,
        });
      }
      return null;
    }
    const added = freshLayout && kind === "personal" && await firstMeetingsFolder(ctx, workspaceId);
    if (state?.scaffoldDerived === true) {
      if (added) await refreshSnapshot(ctx, workspaceId);
      return null;
    }
    const base = kind === "shared" ? "team" : "private";
    // A shared context's `index.md` is its front page, the first thing a member's client reads, and it sits at
    // the root where no folder default reaches: it is opened to the workspace by name, as the scaffold always did.
    const targets = kind === "shared" ? [...paths, INDEX_KEY] : paths;
    for (const path of targets) {
      const row = await nodeAt(ctx.db, workspaceId, path);
      if (row === null || row.access !== undefined) continue;
      const grants = await ctx.db
        .query("nodeAccess")
        .withIndex("by_node", (q) => q.eq("nodeId", row._id))
        .collect();
      if (grants.some((grant) => grant.source !== "privacy.md")) continue;
      await ctx.db.patch(row._id, { access: { base } });
    }
    await refreshSnapshot(ctx, workspaceId);
    const after = await ctx.db
      .query("nodeAccessState")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique();
    if (after !== null) await ctx.db.patch(after._id, { scaffoldDerived: true });
    return null;
  },
});
