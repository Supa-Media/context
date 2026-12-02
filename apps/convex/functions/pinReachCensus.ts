/**
 * What an account that reaches the pinned workspace through the pin alone can read there, counted from the live rows
 * (Steve Jobs, 2026-12-02: a brand-new account lists `@context-lc` in its switcher; check the stored access, not the
 * display; `docs/decisions/privacy-and-sharing/all-context-users.md`).
 *
 * A pin reader has no membership row (`lib/pinnedContext.ts`). Once the switch `nodeMigration.pinnedAccountsAt` is
 * set they read as a guest: the rows rendered for guests, the names of the rows granted to `accounts`, and
 * `READS_AS_GUEST` (`lib/pinnedReaders.ts`). Before it, they read at `team` with no names. This judges every live
 * note in the pinned workspace the way `authorizeFileAccess` clears a pin reader, through the same `canSee` every
 * read path uses, and says how many notes that opens and where:
 *
 *  - `switchOn` / `switchDone`: whether pin readers read as guests yet, and whether the second pass finished;
 *  - `notes` / `visible`: live notes, and how many of them a pin reader sees;
 *  - `sensitive`: notes a pin reader sees beneath the folders that hold people's words (`SENSITIVE`); each should be 0;
 *  - `byTop`: notes a pin reader sees, by top-level folder of the pinned workspace (staff's own folders, which every
 *    account's orient already lists), so the open set can be told from what the owner meant to open.
 *
 * Read only. It names no person, no id and no note: it is run from the `Pin reach census` workflow, whose log is
 * public.
 */

import { internalQuery, type QueryCtx } from "../_generated/server";
import { pinnedContextWorkspace } from "./lib/pinnedContext";
import { guestNamesIn, pinReadersAreGuests } from "./lib/pinnedReaders";
import { canSee } from "./lib/privacy";
import { rulesForReaders } from "./lib/nodes/readerRules";
import { nodePaths } from "./lib/nodes/paths";

/** Folders whose notes carry people's words, so a pin reader must see none of them. */
export const SENSITIVE = ["areas/tex-reviews", "areas/tex-bugs", "inbox", "tex", "archive"] as const;

/** At most this many rows are walked; the answer says when there were more. */
const MAX_ROWS = 20_000;

export type PinReachCensus =
  | { pinned: false }
  | {
      pinned: true;
      switchOn: boolean;
      switchDone: boolean;
      notes: number;
      visible: number;
      sensitive: Record<string, number>;
      byTop: Record<string, number>;
      truncated: boolean;
    };

function under(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`);
}

export async function pinReach(ctx: QueryCtx): Promise<PinReachCensus> {
  const pinned = await pinnedContextWorkspace(ctx);
  if (pinned === null) return { pinned: false };
  const migration = await ctx.db.query("nodeMigration").first();
  const switchOn = await pinReadersAreGuests(ctx.db);
  // Exactly what `authorizeFileAccess` hands a pin reader: scope `team`, the guest names (none before the switch).
  const names = new Set((await guestNamesIn(ctx, pinned._id)).map((name) => `@${name}`));
  const { rules, overrides } = await rulesForReaders(ctx, pinned._id, switchOn ? "guest" : "member");

  const sensitive: Record<string, number> = Object.fromEntries(SENSITIVE.map((root) => [root, 0]));
  const byTop: Record<string, number> = {};
  let notes = 0;
  let visible = 0;
  let walked = 0;
  const paths = await nodePaths(ctx.db, pinned._id);
  await paths.walk("", undefined, (row) => {
    walked += 1;
    if (row.goneAt === undefined && row.kind === "file") {
      notes += 1;
      if (canSee(row.path, "team", rules, overrides, names)) {
        visible += 1;
        const top = row.path.includes("/") ? row.path.slice(0, row.path.indexOf("/")) : "(top level)";
        byTop[top] = (byTop[top] ?? 0) + 1;
        for (const root of SENSITIVE) if (under(row.path, root)) sensitive[root]! += 1;
      }
    }
    return walked < MAX_ROWS;
  });
  return {
    pinned: true,
    switchOn,
    switchDone: migration?.pinnedAccountsDoneAt !== undefined,
    notes,
    visible,
    sensitive,
    byTop,
    truncated: walked >= MAX_ROWS,
  };
}

export const run = internalQuery({
  args: {},
  handler: async (ctx): Promise<PinReachCensus> => await pinReach(ctx),
});
