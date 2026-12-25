/**
 * HOW MUCH THE LISTS ON TEX'S GROUP CHATS CHANGED IN A FEW HOURS, AS TOTALS. Read only, from the `access.list` rows of
 * the audit trail (`lib/nodes/setAccess.ts`), for the texting Worker's own door (`lib/gatewayRoutes/agentTextGroupRoster.ts`):
 *
 *  - `home`: the chats' homes, whose rows carry `CHAT_HOMES_CLIENT_ID`. A turn and a member list are written alike;
 *  - `older`: the folders chats had before homes, whose rows carry `TEXTS_GROUP_CLIENT_ID`;
 *  - `chats`: the chats those belong to, and `withOlder` how many of them have, or had a change to, an older folder. A
 *    changed folder no chat keeps any more counts as one chat;
 *  - `other`: rows of either kind about anything else, so that none is passed over in silence.
 *
 * `added` and `removed` are people. `raised` and `lowered` are entries, a group's included, whose role changed. Totals and
 * fixed labels only: never an id, a path, a name, an address or a time. Every read is capped, and the first thing that
 * goes past a cap or can't be read ends it with a label and no totals. Every workspace's rows are read, so a chat that has
 * moved to another workspace since is counted too.
 */

import { v, type Infer } from "convex/values";
import { internal } from "../_generated/api";
import { internalQuery } from "./lib/rowWatch/mutations";
import type { Doc, Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { CHAT_HOMES_CLIENT_ID } from "./lib/nodes/sealedChats";
import { located } from "./lib/nodes/paths";
import { pinnedContextWorkspace } from "./lib/pinnedContext";
import { chatHomePath } from "./lib/textGroupHome";
import { TEXTS_GROUP_CLIENT_ID } from "./textGroups";

/** The longest stretch one call reads. */
export const MAX_SPAN_MS = 3 * 60 * 60_000;
/** One query's share of it, and how far a row's own time may be from when it was written. */
export const PIECE_MS = 15 * 60_000;
const SKEW_MS = 60_000;
/** Most chats and audit rows one query reads, and changes one call counts. */
export const MAX_CHATS = 1_000;
export const MAX_ROWS = 6_000;
export const MAX_CHANGES = 200;

type Label = "bad_window" | "no_pin" | "too_many_chats" | "too_many_rows" | "too_many_changes" | "unreadable";
type Tally = { folders: number; added: number; removed: number; raised: number; lowered: number };

const tally = v.object({ folders: v.number(), added: v.number(), removed: v.number(), raised: v.number(), lowered: v.number() });
const answer = v.union(
  v.object({ ok: v.literal(false), why: v.string() }),
  v.object({ ok: v.literal(true), chats: v.number(), withOlder: v.number(), home: tally, older: tally, other: v.number() }),
);

/** `kind:id:role`, comma separated, as `writeRowAccess` records a list's change, by who holds it; null for anything else. */
export function heldIn(value: unknown): Map<string, "view" | "edit"> | null {
  const held = new Map<string, "view" | "edit">();
  if (value === "") return held;
  if (typeof value !== "string") return null;
  for (const token of value.split(",")) {
    const found = /^((?:user|group|email|members):[^:,]*):(view|edit)$/.exec(token);
    if (found === null) return null;
    held.set(found[1]!, found[2] as "view" | "edit");
  }
  return held;
}

/** One change counted into `into`; false when it can't be read. */
export function count(into: Tally, details: Doc<"auditEvents">["details"]): boolean {
  const [added, removed] = [heldIn(details?.added), heldIn(details?.removed)];
  if (added === null || removed === null) return false;
  const person = (who: string) => who.startsWith("user:") || who.startsWith("email:");
  for (const [who, role] of added) {
    const before = removed.get(who);
    if (before === undefined) into.added += person(who) ? 1 : 0;
    else if (before !== role) into[role === "edit" ? "raised" : "lowered"] += 1;
  }
  for (const who of removed.keys()) if (!added.has(who) && person(who)) into.removed += 1;
  return true;
}

const kind = v.union(v.literal("home"), v.literal("older"), v.literal("other"));
/** One changed list in a piece of the hours: whose folder it is, by row and by chat, and what changed. For `changesIn` alone. */
const change = v.object({ kind, node: v.string(), chat: v.string(), withOlder: v.boolean(), tally });
type Change = Infer<typeof change>;

const none = (): Tally => ({ folders: 0, added: 0, removed: 0, raised: 0, lowered: 0 });

/**
 * One piece of the hours, across every workspace: a chat's row doesn't say which workspaces it has left, and somebody may
 * have come off a folder in one of those. Rows are found by when they were written, which is the `at` they carry
 * (`lib/audit.ts`), give or take `SKEW_MS`.
 */
export const totals = internalQuery({
  args: { from: v.number(), to: v.number() },
  returns: v.union(v.object({ ok: v.literal(false), why: v.string() }), v.object({ ok: v.literal(true), changes: v.array(change) })),
  handler: async (ctx, { from, to }) => {
    const stop = (why: Label) => ({ ok: false as const, why });
    if (!(Number.isFinite(from) && Number.isFinite(to) && from > 0 && to > from && to - from <= PIECE_MS)) return stop("bad_window");
    const pinned = await pinnedContextWorkspace(ctx);
    if (pinned === null) return stop("no_pin");
    const chats = await ctx.db.query("textGroups").take(MAX_CHATS + 1);
    if (chats.length > MAX_CHATS) return stop("too_many_chats");

    const homes = new Map<string, Id<"textGroups">>();
    const olders = new Map<string, Id<"textGroups">>();
    for (const chat of chats) {
      if (chat.homeWords !== undefined) homes.set(chatHomePath(chat.homeWords), chat._id);
      if (chat.workspaceId !== undefined && chat.guestFolder !== undefined) olders.set(`${chat.workspaceId} ${chat.guestFolder}`, chat._id);
      if (chat.guestLeft !== undefined) olders.set(`${chat.guestLeft.workspaceId} ${chat.guestLeft.path}`, chat._id);
    }
    const keepsOlder = new Set<string>(olders.values());

    const events = await ctx.db
      .query("auditEvents")
      .withIndex("by_creation_time", (q) => q.gte("_creationTime", from - SKEW_MS).lt("_creationTime", to + SKEW_MS))
      .take(MAX_ROWS + 1);
    if (events.length > MAX_ROWS) return stop("too_many_rows");
    const folders = new Map<string, Pick<Change, "kind" | "chat" | "withOlder">>();
    const changes: Change[] = [];
    for (const event of events) {
      if (event.at < from || event.at >= to || event.action !== "access.list") continue;
      if (event.actorClientId !== CHAT_HOMES_CLIENT_ID && event.actorClientId !== TEXTS_GROUP_CLIENT_ID) continue;
      if (changes.length >= MAX_CHANGES) return stop("too_many_changes");
      const node = ctx.db.normalizeId("nodes", String(event.details?.nodeId ?? ""));
      if (node === null) return stop("unreadable");
      let found = folders.get(node);
      if (found === undefined) {
        const row = await ctx.db.get(node);
        const path = row === null ? null : ((await located(ctx.db, row))?.path ?? null);
        const isHome = event.actorClientId === CHAT_HOMES_CLIENT_ID;
        const chat = path === null ? undefined : isHome ? (event.workspaceId === pinned._id ? homes.get(path) : undefined) : olders.get(`${event.workspaceId} ${path}`);
        // A chat's Tex may share a note somebody asked it to: that is no folder of the chat's.
        const which = isHome ? (chat === undefined ? "other" : "home") : chat !== undefined || row === null || row.kind === "folder" ? "older" : "other";
        found = { kind: which, chat: chat ?? node, withOlder: which === "older" || (chat !== undefined && keepsOlder.has(chat)) };
        folders.set(node, found);
      }
      const into = none();
      if (found.kind !== "other" && !count(into, event.details)) return stop("unreadable");
      changes.push({ ...found, node, tally: into });
    }
    return { ok: true as const, changes };
  },
});

/** The whole stretch, a piece at a time, added up. No row or chat leaves here: totals, or a label. */
export async function changesIn(ctx: Pick<ActionCtx, "runQuery">, { from, to }: { from: number; to: number }): Promise<Infer<typeof answer>> {
  if (!(from > 0 && to > from && to - from <= MAX_SPAN_MS)) return { ok: false, why: "bad_window" };
  const [home, older] = [none(), none()];
  const [nodes, chats, withOlder] = [new Set<string>(), new Set<string>(), new Set<string>()];
  let [other, changes] = [0, 0];
  for (let start = from; start < to; start += PIECE_MS) {
    const piece = await ctx.runQuery(internal.functions.texChatChanges.totals, { from: start, to: Math.min(to, start + PIECE_MS) });
    if (!piece.ok) return piece;
    changes += piece.changes.length;
    if (changes > MAX_CHANGES) return { ok: false, why: "too_many_changes" };
    for (const one of piece.changes) {
      if (one.kind === "other") {
        other += 1;
        continue;
      }
      const into = one.kind === "home" ? home : older;
      for (const key of ["added", "removed", "raised", "lowered"] as const) into[key] += one.tally[key];
      if (!nodes.has(one.node)) into.folders += 1;
      nodes.add(one.node);
      chats.add(one.chat);
      if (one.withOlder) withOlder.add(one.chat);
    }
  }
  return { ok: true, chats: chats.size, withOlder: withOlder.size, home, older, other };
}
