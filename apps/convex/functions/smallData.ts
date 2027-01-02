/**
 * A workspace's small data in the control plane (`lib/schema/smallData.ts`):
 * the forwarding ledger, and the import and exit of its bucket files. Internal
 * only. The gateway reaches the ledger through `/gateway/tree/facts` and
 * records through `/gateway/tree/touch`; the console's file operations through
 * the store the credential barrier opens (`lib/smallData/attach.ts`).
 *
 * Folder and note icons and the workspace's own emoji names were here too; the
 * workspace's object owns them now (`lib/smallData/looks.ts`).
 *
 * Every change asks for a sync (`lib/smallData/sync.ts`). See
 * `docs/decisions/app-and-console/convex-small-data.md` and
 * `docs/decisions/app-and-console/looks-in-objects.md`.
 */

import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { forwardedSince, ledgerOf, ledgerRows, recordForwardingMoves } from "./lib/smallData/forwarding";
import { importSmallData } from "./lib/smallData/importing";
import { emojiRows, iconRows } from "./lib/smallData/looksRows";
import { exportOwed, iconsOwed, ledgerOwed, requestSmallDataSync, smallDataStateOf } from "./lib/smallData/state";
import { sendLedgerToObject } from "./lib/smallData/objectLedger";

const kind = v.union(v.literal("note"), v.literal("folder"));
const entry = v.object({ from: v.string(), to: v.string(), kind, at: v.number() });
const move = v.object({ from: v.string(), to: v.string(), kind });
const emoji = v.object({ name: v.string(), leaf: v.string() });
const icon = v.object({ path: v.string(), icon: v.string() });

/* --------------------------------- reads --------------------------------- */

/** The whole ledger, oldest first. Unfiltered: a caller decides who may see each end. */
export const ledger = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.array(entry),
  handler: async (ctx, { workspaceId }) => ledgerOf(await ledgerRows(ctx.db, workspaceId)).entries,
});

/**
 * Where each path is now, by the moves made since `since`. Unfiltered, like `ledger`: the one caller (a share
 * read, `shares/readPath.ts`) reads each answer again at `team` scope.
 */
export const forward = internalQuery({
  args: { workspaceId: v.id("workspaces"), paths: v.array(v.string()), since: v.number() },
  returns: v.array(v.string()),
  handler: async (ctx, { workspaceId, paths, since }) => {
    const held = ledgerOf(await ledgerRows(ctx.db, workspaceId));
    return paths.map((path) => forwardedSince(held, path, since) ?? path);
  },
});

/* --------------------------------- writes -------------------------------- */

/** Moves recorded in the ledger, collapsed and capped by the engine. */
export const recordForwarding = internalMutation({
  args: { workspaceId: v.id("workspaces"), moves: v.array(move), now: v.number() },
  returns: v.null(),
  handler: async (ctx, { workspaceId, moves, now }): Promise<null> => {
    await recordForwardingMoves(ctx, workspaceId, moves, now);
    return null;
  },
});

/* ------------------------------- the sync -------------------------------- */

/**
 * What the sync needs: the ledger with its version when its file is owed, and where the icons and emoji names stand:
 * whether the bucket's own were imported, whether the workspace's object was given them, and the rows still to give it
 * (`lib/smallData/looks.ts`), empty once it was. `owed` is set while a bucket the workspace moved to has no icons' file.
 */
export const snapshot = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.object({
    forwarding: v.union(v.null(), v.object({ version: v.number(), entries: v.array(entry) })),
    looks: v.object({ imported: v.boolean(), carried: v.boolean(), owed: v.union(v.null(), v.number()), icons: v.array(icon), emoji: v.array(emoji) }),
  }),
  handler: async (ctx, { workspaceId }) => {
    const state = await smallDataStateOf(ctx.db, workspaceId);
    const carried = state?.looksCarriedAt !== undefined;
    return {
      forwarding:
        state !== null && ledgerOwed(state)
          ? { version: state.forwardingVersion, entries: ledgerOf(await ledgerRows(ctx.db, workspaceId)).entries }
          : null,
      looks: {
        imported: state?.importedAt !== undefined,
        carried,
        owed: state !== null && iconsOwed(state) ? state.iconsVersion : null,
        icons: carried ? [] : (await iconRows(ctx.db, workspaceId)).flatMap((row) => (row.icon === null ? [] : [{ path: row.path, icon: row.icon }])),
        emoji: carried ? [] : (await emojiRows(ctx.db, workspaceId)).map(({ name, leaf }) => ({ name, leaf })),
      },
    };
  },
});

/** The bucket's files, read once, merged in (`lib/smallData/importing.ts`). */
export const imported = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    forwarding: v.array(entry),
    icons: v.array(icon),
    emoji: v.array(emoji),
    now: v.number(),
  },
  returns: v.object({ imported: v.boolean() }),
  handler: async (ctx, { workspaceId, now, ...found }) => await importSmallData(ctx, workspaceId, found, now),
});

/**
 * The files were written from these versions. Releases the lease, or, when a
 * change moved a version since, keeps it and schedules the next round.
 */
export const exported = internalMutation({
  args: { workspaceId: v.id("workspaces"), forwarding: v.optional(v.number()), icons: v.optional(v.number()) },
  returns: v.object({ again: v.boolean() }),
  handler: async (ctx, { workspaceId, forwarding, icons }) => {
    const state = await smallDataStateOf(ctx.db, workspaceId);
    if (state === null) return { again: false };
    const next = {
      ...state,
      forwardingExported: Math.max(state.forwardingExported, forwarding ?? 0),
      iconsExported: Math.max(state.iconsExported, icons ?? 0),
    };
    await ctx.db.patch(state._id, { forwardingExported: next.forwardingExported, iconsExported: next.iconsExported, syncAt: undefined });
    if (!exportOwed(next) || next.importedAt === undefined) return { again: false };
    return { again: await requestSmallDataSync(ctx, workspaceId) };
  },
});

/** A sync that failed: the lease goes, and the next change or the cron tries again. */
export const released = internalMutation({
  args: { workspaceId: v.id("workspaces") },
  returns: v.null(),
  handler: async (ctx, { workspaceId }): Promise<null> => {
    const state = await smallDataStateOf(ctx.db, workspaceId);
    if (state !== null) await ctx.db.patch(state._id, { syncAt: undefined });
    return null;
  },
});

/** Ask for a sync if one is wanted (a reader whose workspace has not been imported). */
export const request = internalMutation({
  // `objectLedger`: the gateway asked here for a ledger its workspace object did not answer, so the object is sent
  // the whole ledger (`lib/smallData/objectLedger.ts`): the first send is how a workspace's ledger moves there.
  // `looksCarried`: the workspace's object now owns the icons and emoji names (`lib/smallData/looks.ts`).
  args: { workspaceId: v.id("workspaces"), objectLedger: v.optional(v.boolean()), looksCarried: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { workspaceId, objectLedger, looksCarried }): Promise<null> => {
    if (looksCarried === true) {
      // None only where the workspace was deleted meanwhile: a carry follows an import, which made it.
      const state = await smallDataStateOf(ctx.db, workspaceId);
      if (state !== null && state.looksCarriedAt === undefined) await ctx.db.patch(state._id, { looksCarriedAt: Date.now() });
      return null;
    }
    await requestSmallDataSync(ctx, workspaceId);
    if (objectLedger === true) await sendLedgerToObject(ctx, workspaceId);
    return null;
  },
});
