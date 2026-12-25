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
 * goes past a cap or can't be read ends it with a label and no totals.
 */

import { v } from "convex/values";
import { internalQuery } from "./lib/rowWatch/mutations";
import type { Doc, Id } from "../_generated/dataModel";
import { CHAT_HOMES_CLIENT_ID } from "./lib/nodes/sealedChats";
import { located } from "./lib/nodes/paths";
import { pinnedContextWorkspace } from "./lib/pinnedContext";
import { chatHomePath } from "./lib/textGroupHome";
import { TEXTS_GROUP_CLIENT_ID } from "./textGroups";

/** The longest stretch one call reads. */
export const MAX_SPAN_MS = 3 * 60 * 60_000;
/** Most chats, audit rows across every workspace, and changed folders one call reads. */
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

export const totals = internalQuery({
  args: { from: v.number(), to: v.number() },
  returns: answer,
  handler: async (ctx, { from, to }) => {
    const stop = (why: Label) => ({ ok: false as const, why });
    if (!(Number.isFinite(from) && Number.isFinite(to) && from > 0 && to > from && to - from <= MAX_SPAN_MS)) return stop("bad_window");
    const pinned = await pinnedContextWorkspace(ctx);
    if (pinned === null) return stop("no_pin");
    const chats = await ctx.db.query("textGroups").take(MAX_CHATS + 1);
    if (chats.length > MAX_CHATS) return stop("too_many_chats");

    const homes = new Map<string, Id<"textGroups">>();
    const olders = new Map<string, Id<"textGroups">>();
    const workspaces = new Set<Id<"workspaces">>([pinned._id]);
    for (const chat of chats) {
      if (chat.homeWords !== undefined) homes.set(chatHomePath(chat.homeWords), chat._id);
      if (chat.workspaceId !== undefined) workspaces.add(chat.workspaceId);
      if (chat.workspaceId !== undefined && chat.guestFolder !== undefined) olders.set(`${chat.workspaceId} ${chat.guestFolder}`, chat._id);
      if (chat.guestLeft !== undefined) {
        workspaces.add(chat.guestLeft.workspaceId);
        olders.set(`${chat.guestLeft.workspaceId} ${chat.guestLeft.path}`, chat._id);
      }
    }

    const none = (): Tally => ({ folders: 0, added: 0, removed: 0, raised: 0, lowered: 0 });
    const [home, older] = [none(), none()];
    const folders = new Map<string, "home" | "older" | "other">();
    const changed = new Set<string>();
    const withOlder = new Set<string>();
    const keepsOlder = new Set<string>(olders.values());
    let [other, rows, changes] = [0, 0, 0];
    for (const workspaceId of workspaces) {
      const events = await ctx.db
        .query("auditEvents")
        .withIndex("by_workspace_at", (q) => q.eq("workspaceId", workspaceId).gte("at", from).lt("at", to))
        .take(MAX_ROWS - rows + 1);
      rows += events.length;
      if (rows > MAX_ROWS) return stop("too_many_rows");
      for (const event of events) {
        if (event.action !== "access.list") continue;
        if (event.actorClientId !== CHAT_HOMES_CLIENT_ID && event.actorClientId !== TEXTS_GROUP_CLIENT_ID) continue;
        if (++changes > MAX_CHANGES) return stop("too_many_changes");
        const nodeId = ctx.db.normalizeId("nodes", String(event.details?.nodeId ?? ""));
        if (nodeId === null) return stop("unreadable");
        let kind = folders.get(nodeId);
        if (kind === undefined) {
          const row = await ctx.db.get(nodeId);
          const path = row === null ? null : ((await located(ctx.db, row))?.path ?? null);
          const isHome = event.actorClientId === CHAT_HOMES_CLIENT_ID;
          // A chat's Tex may share a note somebody asked it to: that is no folder of the chat's.
          const chat = path === null ? undefined : isHome ? (workspaceId === pinned._id ? homes.get(path) : undefined) : olders.get(`${workspaceId} ${path}`);
          if (isHome) kind = chat === undefined ? "other" : "home";
          else kind = chat !== undefined || row === null || row.kind === "folder" ? "older" : "other";
          folders.set(nodeId, kind);
          if (kind !== "other") {
            (kind === "home" ? home : older).folders += 1;
            const of = chat ?? nodeId;
            changed.add(of);
            if (kind === "older" || keepsOlder.has(of)) withOlder.add(of);
          }
        }
        if (kind === "other") other += 1;
        else if (!count(kind === "home" ? home : older, event.details)) return stop("unreadable");
      }
    }
    return { ok: true as const, chats: changed.size, withOlder: withOlder.size, home, older, other };
  },
});
