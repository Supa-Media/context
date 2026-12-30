/**
 * A read-only dry run of the access rules a workspace object renders, against Convex's own (owner, 2026-11-01;
 * `docs/decisions/storage-and-credentials/workspace-objects.md`). For every workspace at `home: "object"`, Convex
 * sends its access set and its rendered member and guest rules to the object's `ws.access.check`, which renders
 * the rules from the set and compares. It also compares the same rules with what the object renders from the set it
 * already holds (`held`): the rows the gateway judges a binding by once it stops asking Convex (SUPA-93 step 1). The object stores nothing from it, and nothing in Convex changes.
 *
 * With `resync: true` it also queues the ordinary access push (the round an access change sends, `ws.apply` with
 * `access` and the rules) for each workspace whose object holds no set, holds one at an older version than Convex's,
 * or holds one that renders other rules. The object keeps it by its own rule (`accessRows.js` `put`: never over a
 * later version or one it minted), so a held set at a newer version is left as it is and stays counted skipped. A held
 * set that renders other rules at a version the object minted itself (`heldDetail` `minted:same`) gets Convex's set
 * taken again one version up first, so the push is above it (`chatHomesPush.push` `above`).
 *
 * With `grants: true` it checks outsiders' grants instead (SUPA-93 step 2, `lib/grants/grantsParity.ts`): for every
 * person an access set names by account or address, on every row naming them, Convex's guest view
 * (`shares.authorizeGrantRead`) against the object's (`ws.grants.view`). A workspace whose copy has stopped
 * (`copyStale`) is skipped as `skipped:copy-stale`: Convex's copy is the stale side there and refuses on purpose, so
 * counting its refusal against the object would report a false `object-only` difference. The rules comparison is not
 * run then.
 *
 * Counts and the workspace's Convex id only, never a path, a name or a message: the workflow's log is public. A
 * workspace whose call fails is recorded with the error's name and counted; the rest are still checked.
 * Internal only; run by `.github/workflows/workspace-object-access-parity.yml`.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalAction, internalQuery, type ActionCtx } from "../_generated/server";
import { objectDoor } from "./lib/rowWatch/objectDoor";
import { copyStale } from "./lib/nodes/treeCopyStop";
import { compareGrants } from "./lib/grants/grantsParity";

/** Workspaces per page when the caller names none. Each is one read and one door call. */
const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 200;

type Compared = {
  equal: boolean;
  folders?: { missing: number; extra: number; differs: number };
  notes?: { missing: number; extra: number; differs: number };
};
type Audience = Compared | { skipped: string };
type Audiences = Partial<Record<"member" | "guest" | "setup" | "chat" | "chatView", Audience>>;
type Checked = { version?: number; skipped?: string; audiences?: Audiences };
/** How the object made the set it holds (`serveAccess.js`): the last version it minted itself, and what it holds. */
type HeldMade = { minted?: number | null; rows?: number; pending?: number };
type CheckAnswer = Checked & { version: number; held?: Checked & HeldMade };

const rowValidator = v.object({
  workspaceId: v.string(),
  version: v.optional(v.number()),
  member: v.string(),
  guest: v.string(),
  setup: v.optional(v.string()),
  chat: v.optional(v.string()),
  chatView: v.optional(v.string()),
  held: v.optional(v.string()),
  /** For a held set that differs: how it was made and by how much, counts only (`heldDetail`). */
  heldDetail: v.optional(v.string()),
  /** With `grants: true`: the workspace's outsider grants compared (`grantsParity.ts` `grantsWord`), counts only. */
  grants: v.optional(v.string()),
  skipped: v.optional(v.string()),
  error: v.optional(v.string()),
});

const resultValidator = v.object({
  checked: v.number(),
  equal: v.number(),
  differs: v.number(),
  skipped: v.number(),
  failed: v.number(),
  /** Workspaces whose access push was queued (`resync: true`). */
  resynced: v.optional(v.number()),
  rows: v.array(rowValidator),
  next: v.union(v.string(), v.null()),
});

const counts = (part: { missing: number; extra: number; differs: number }) => `${part.missing}/${part.extra}/${part.differs}`;

/** One audience as the report words it: `equal`, `differs f:<missing>/<extra>/<differs> n:<missing>/<extra>/<differs>`, or why not compared. */
function audienceWord(audience: Audience | undefined): string {
  if (audience === undefined) return "absent";
  if ("skipped" in audience) return `skipped:${audience.skipped}`;
  if (audience.equal) return "equal";
  // The object could not render one rule per path (`accessRows.js` `check`): a difference with no counts.
  if (audience.folders === undefined || audience.notes === undefined) return "differs render";
  return `differs f:${counts(audience.folders)} n:${counts(audience.notes)}`;
}

/**
 * The held-set comparison in one word: `equal`, `differs <audiences>`, `skipped:<why>` (no set held yet, a move part
 * way, or a held set at another access version than Convex's: `version-older` or `version-newer` than `version`,
 * Convex's own), or `absent` from an object that does not answer it.
 */
export function heldWord(held: Checked | undefined, version?: number): string {
  if (held === undefined) return "absent";
  if (held.skipped !== undefined) return `skipped:${held.skipped}`;
  if (version !== undefined && held.version !== undefined && held.version !== version) {
    return held.version < version ? "skipped:version-older" : "skipped:version-newer";
  }
  const entries = Object.entries(held.audiences ?? {}).filter((entry): entry is [string, Audience] => entry[1] !== undefined);
  const differ = entries.filter(([, audience]) => !("skipped" in audience) && !audience.equal).map(([name]) => name);
  if (differ.length > 0) return `differs ${differ.join(",")}`;
  const skipped = entries.find(([, audience]) => "skipped" in audience);
  if (skipped !== undefined) return `skipped:${(skipped[1] as { skipped: string }).skipped}`;
  return entries.length > 0 ? "equal" : "absent";
}

/**
 * For a held set that differs, in one line of counts: whether its version is one the object minted itself
 * (`minted:same`, which a push at that version can never replace, `accessRows.js` `put`; `minted:older` or
 * `minted:none`), how many rows and pending entries it holds against Convex's, and each differing audience's
 * `f:<missing>/<extra>/<differs> n:<missing>/<extra>/<differs>`. Undefined for any other held word.
 */
export function heldDetail(
  held: (Checked & HeldMade) | undefined,
  word: string,
  convex: { version: number; rows: number; pending: number },
): string | undefined {
  if (held === undefined || !word.startsWith("differs")) return undefined;
  const minted = held.minted === undefined ? "unknown" : held.minted === null ? "none" : held.minted >= convex.version ? "same" : "older";
  const parts = [
    `minted:${minted}`,
    `rows:${held.rows ?? "?"}/${convex.rows}`,
    `pending:${held.pending ?? "?"}/${convex.pending}`,
  ];
  for (const [name, audience] of Object.entries(held.audiences ?? {})) {
    if (audience === undefined || "skipped" in audience || audience.equal) continue;
    parts.push(`${name} ${audienceWord(audience).replace(/^differs /, "")}`);
  }
  return parts.join(" ");
}

/** Whether Convex's copy is stale for this workspace (`copyStale`), read by the grants dry run. */
export const grantsCopyStale = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.boolean(),
  handler: async (ctx, { workspaceId }) => await copyStale(ctx, workspaceId),
});

/** The error's name, never its message: messages can carry paths. */
function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "UnknownError";
}

/** Asks one workspace's object to render and compare. Throws when the object cannot be reached or refuses. */
async function checkOne(ctx: ActionCtx, workspaceId: Id<"workspaces">) {
  const member = await ctx.runQuery(internal.functions.nodesPrivacy.authority, { workspaceId, audience: "member" });
  const guest = await ctx.runQuery(internal.functions.nodesPrivacy.authority, { workspaceId, audience: "guest" });
  const access = await ctx.runQuery(internal.functions.nodesPrivacy.accessSet, { workspaceId });
  // Tex's own readings (SUPA-93 step 1): its setup read, and a chat holding every row it could (to edit) and the same
  // rows only to view (`readOnly`). The chat's names are the row tokens the guest rules name, never read by a person.
  const setup = await ctx.runQuery(internal.functions.nodesPrivacy.authority, { workspaceId, setupOnly: true });
  const tokens = new Set<string>();
  if (!("folders" in guest)) throw new Error("the guest rules were not rendered");
  for (const vis of [...guest.folders.map((f) => f.visibility), ...guest.notes.map((n) => n.visibility)]) if (vis.startsWith("@#")) tokens.add(vis);
  const viewNames = [...tokens];
  const editNames = [...tokens, ...[...tokens].map((token) => `${token}!edit`)];
  const chat = await ctx.runQuery(internal.functions.nodesPrivacy.authority, { workspaceId, chatNames: editNames });
  const chatView = await ctx.runQuery(internal.functions.nodesPrivacy.authority, { workspaceId, chatNames: viewNames });
  const call = objectDoor(ctx, workspaceId);
  const sent = { version: access.version, rows: access.rows.length, pending: (access.pending ?? []).length };
  const answer = await call<CheckAnswer>("ws.access.check", {
    access,
    rules: { member, guest, setup, chat: { ...chat, chatNames: editNames }, chatView: { ...chatView, chatNames: viewNames } },
    held: true,
  });
  return { answer, sent };
}

/**
 * One page of the dry run over every object-home workspace, in the order `atHome` lists them. `after` is the last
 * workspace id of the previous page; `next` is null when the page reached the end.
 */
export const dryRun = internalAction({
  args: { after: v.optional(v.string()), limit: v.optional(v.number()), resync: v.optional(v.boolean()), grants: v.optional(v.boolean()) },
  returns: resultValidator,
  handler: async (ctx, { after, limit, resync, grants }) => {
    if (grants === true && resync === true) throw new Error("the grants dry run takes no resync");
    const size = Math.min(Math.max(Math.floor(limit ?? DEFAULT_LIMIT), 1), MAX_LIMIT);
    const all: Id<"workspaces">[] = await ctx.runQuery(internal.functions.workspaceObjectsRows.atHome, { home: "object" });
    const start = after === undefined ? 0 : all.indexOf(after as Id<"workspaces">) + 1;
    if (after !== undefined && start === 0) throw new Error("the cursor is not an object-home workspace; start again without it");
    const page = all.slice(start, start + size);

    const result = { checked: 0, equal: 0, differs: 0, skipped: 0, failed: 0, resynced: 0 };
    const rows: {
      workspaceId: string;
      version?: number;
      member: string;
      guest: string;
      setup?: string;
      chat?: string;
      chatView?: string;
      held?: string;
      heldDetail?: string;
      grants?: string;
      skipped?: string;
      error?: string;
    }[] = [];

    for (const workspaceId of page) {
      result.checked += 1;
      if (grants === true) {
        try {
          const access = await ctx.runQuery(internal.functions.nodesPrivacy.accessSet, { workspaceId });
          const word = await compareGrants(ctx, workspaceId, access);
          if (word.startsWith("differs")) result.differs += 1;
          else if (word.startsWith("skipped")) result.skipped += 1;
          else result.equal += 1;
          rows.push({ workspaceId: String(workspaceId), member: "unchecked", guest: "unchecked", grants: word });
        } catch (error) {
          result.failed += 1;
          rows.push({ workspaceId: String(workspaceId), member: "unchecked", guest: "unchecked", grants: "unchecked", error: errorName(error) });
        }
        continue;
      }
      try {
        const { answer, sent } = await checkOne(ctx, workspaceId);
        const member = audienceWord(answer.audiences?.member);
        const guest = audienceWord(answer.audiences?.guest);
        const setup = audienceWord(answer.audiences?.setup);
        const chat = audienceWord(answer.audiences?.chat);
        const chatView = audienceWord(answer.audiences?.chatView);
        const held = heldWord(answer.held, answer.version);
        const detail = heldDetail(answer.held, held, sent);
        const audiences = Object.values(answer.audiences ?? {});
        const differs = held.startsWith("differs") || audiences.some((audience) => audience !== undefined && !("skipped" in audience) && !audience.equal);
        // A workspace whose held set could not be compared is not proven equal: counted skipped, with the word saying why.
        const skippedAudience = held !== "equal" || audiences.some((audience) => audience !== undefined && "skipped" in audience);
        const skipped = answer.skipped ?? undefined;
        if (skipped !== undefined || (!differs && skippedAudience)) result.skipped += 1;
        else if (differs) result.differs += 1;
        else result.equal += 1;
        rows.push({
          workspaceId: String(workspaceId),
          version: answer.version,
          member: skipped !== undefined ? `skipped:${skipped}` : member,
          guest: skipped !== undefined ? `skipped:${skipped}` : guest,
          setup: skipped !== undefined ? `skipped:${skipped}` : setup,
          chat: skipped !== undefined ? `skipped:${skipped}` : chat,
          chatView: skipped !== undefined ? `skipped:${skipped}` : chatView,
          held,
          ...(detail !== undefined ? { heldDetail: detail } : {}),
          ...(skipped !== undefined ? { skipped } : {}),
        });
        if (resync === true && skipped === undefined && needsResync(held)) {
          // A differing set the object minted at Convex's version is kept by the object against any push at that
          // version: Convex's set goes one version up first, so the push replaces it.
          const above = held.startsWith("differs") && detail?.startsWith("minted:same") === true;
          await ctx.runMutation(internal.functions.chatHomesPush.push, { workspaceId, ...(above ? { above: true } : {}) });
          result.resynced += 1;
        }
      } catch (error) {
        result.failed += 1;
        rows.push({ workspaceId: String(workspaceId), member: "unchecked", guest: "unchecked", error: errorName(error) });
      }
    }

    const next = start + size < all.length && page.length > 0 ? String(page[page.length - 1]) : null;
    return { ...result, rows, next };
  },
});

/** Whether the ordinary access push could bring this held set level with Convex's: none held, an older one, or other rules. */
export function needsResync(held: string): boolean {
  return held === "skipped:none" || held === "skipped:version-older" || held.startsWith("differs");
}
