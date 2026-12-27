/**
 * Which group chats have their home in the pinned workspace, and which are
 * still kept in their bound workspace (2026-11-01). Every chat is meant to
 * have one (`lib/textGroupHome.ts`, `docs/decisions/texting-assistant/chat-homes.md`),
 * but making one gives up quietly when it fails, and a turn whose chat has no
 * home writes the old note in the bound workspace with nothing logged.
 *
 * Read only. It answers counts and fixed codes, never an id, a path, a name or
 * a key: it is run from the `Tex chat homes census` workflow, whose log is
 * public. `match` picks one chat by the first characters of the hash its
 * memory note is named by (`chat-<12 hex>.md`), so the run can say how that
 * one chat stands without naming it. `keys` is not for that workflow: it adds
 * the keys of the chats that name somebody or keep a number,
 * for the texting Worker's own door (`gatewayRoutes/agentTextGroupRoster.ts`).
 */

import { v } from "convex/values";
import { internalQuery, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { pinnedContextWorkspace } from "./lib/pinnedContext";
import { chatHomeOf, chatHomePath } from "./lib/textGroupHome";
import { chatPeopleOf } from "./lib/textGroupGuestSync";
import { liveNodeAt } from "./lib/nodes/paths";
import { grantedNamesFor } from "./lib/grantedNames";
import { listFolderFromNodes } from "./lib/nodes/listing";
import { clearanceOf } from "./lib/clearance";
import { scopeForRole } from "./lib/filesFns/access";
import { phoneSignInPaused } from "./lib/emailProof";
import { personalWorkspaceOf } from "./textLinks";
import { machinesLentTo } from "./texMachineChats";
import { PINNED_CONTEXT_SLUG } from "@context/shared";

/** How one chat's home stands, as a code. */
type HomeCode = "ok" | "no_words" | "folder_missing" | "not_a_folder" | "no_note_id" | "bound_to_pin";

async function homeCode(ctx: QueryCtx, chat: Doc<"textGroups">, pinned: Id<"workspaces"> | null): Promise<HomeCode> {
  if (pinned !== null && chat.workspaceId === pinned) return "bound_to_pin";
  if (chat.homeWords === undefined) return "no_words";
  if (pinned === null) return "folder_missing";
  const row = await liveNodeAt(ctx.db, pinned, chatHomePath(chat.homeWords));
  if (row === null) return "folder_missing";
  if (row.kind !== "folder") return "not_a_folder";
  if ((await chatHomeOf(ctx, chat._id)) === null) return "no_note_id";
  return "ok";
}

// The job log is public, so a chat's last-seen time is a bucket, never minutes: a row cannot be tied to a person by when they texted.
function seenBucket(ms: number): "under_1h" | "under_1d" | "older" {
  if (ms < 3_600_000) return "under_1h";
  if (ms < 86_400_000) return "under_1d";
  return "older";
}

async function noteHash(groupKey: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(groupKey));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Why the pin does or doesn't resolve (`lib/pinnedContext.ts`): no row by its slug, a row that isn't a shared workspace,
 * a row nobody in `ADMIN_EMAILS` stands behind, or ok. A home-only group turn needs "ok" (`lib/textGroupHomeOnly.ts`).
 */
async function pinWhy(ctx: QueryCtx, pinned: Id<"workspaces"> | null): Promise<"ok" | "no_row" | "not_shared" | "not_vouched"> {
  if (pinned !== null) return "ok";
  const row = await ctx.db
    .query("workspaces")
    .withIndex("by_slug", (q) => q.eq("slug", PINNED_CONTEXT_SLUG))
    .unique();
  if (row === null) return "no_row";
  return row.kind === "shared" ? "not_vouched" : "not_shared";
}

/**
 * Whether the chat's payer can pay, as `homeOnlyTurn` asks before it mints (`lib/textGroupHomeOnly.ts`): who it is
 * (the row's sponsor, else whoever bound it, else nobody yet, when the turn picks one of the people), whether their
 * phone sign-in is paused, and whether they have a personal workspace to meter to.
 */
async function payer(ctx: QueryCtx, chat: Doc<"textGroups">) {
  const who = chat.sponsorId ?? chat.boundBy;
  const source = chat.sponsorId !== undefined ? "sponsor" : chat.boundBy !== undefined ? "bound_by" : "none";
  if (who === undefined) return { payer: source };
  const account = await ctx.db.get(who);
  if (account === null) return { payer: source, payerAccount: "gone" };
  return { payer: source, payerPaused: await phoneSignInPaused(ctx, who), payerPersonal: (await personalWorkspaceOf(ctx, who)) !== null };
}

export const census = internalQuery({
  args: { match: v.optional(v.string()), recent: v.optional(v.number()), keys: v.optional(v.literal(true)) },
  handler: async (ctx, { match, recent, keys }) => {
    const pin = await pinnedContextWorkspace(ctx);
    const pinned = pin?._id ?? null;
    const chats = await ctx.db.query("textGroups").collect();
    const held: string[] = [];
    for (const chat of keys === true ? chats : []) {
      const numbers = await ctx.db.query("chatGuestPhones").withIndex("by_chat", (q) => q.eq("chatId", chat._id)).first();
      if ((chat.homeUsers ?? []).length > 0 || numbers !== null || (await chatPeopleOf(ctx, chat)).length > 0) held.push(chat.groupKey);
    }
    const counts: Record<string, number> = {};
    const now = Date.now();
    let matched: Record<string, unknown>[] = [];
    const wanted = typeof match === "string" && /^[0-9a-f]{8,64}$/.test(match) ? match : null;
    for (const chat of chats) {
      const code = await homeCode(ctx, chat, pinned);
      counts[code] = (counts[code] ?? 0) + 1;
      if (wanted !== null && typeof chat.groupKey === "string" && (await noteHash(chat.groupKey)).startsWith(wanted)) {
        matched.push({
          home: code,
          homeUsers: chat.homeUsers?.length ?? 0,
          sponsored: chat.sponsorId !== undefined,
          boundToAWorkspace: chat.workspaceId !== undefined,
          hoursSinceSeen: Math.round((now - chat.lastSeenAt) / 3_600_000),
        });
      }
    }
    if (matched.length > 3) matched = matched.slice(0, 3);
    // The chats seen most lately, at most 5, each by codes only: a deployment with few chats (staging) is read this way
    // when nobody has the chat's hash, the newest row being the chat that just texted.
    const latest = typeof recent === "number" && recent > 0 ? [...chats].sort((a, b) => b.lastSeenAt - a.lastSeenAt).slice(0, Math.min(5, Math.floor(recent))) : [];
    const recentRows: Record<string, unknown>[] = [];
    for (const chat of latest) {
      recentRows.push({
        home: await homeCode(ctx, chat, pinned),
        homeUsers: chat.homeUsers?.length ?? 0,
        boundToAWorkspace: chat.workspaceId !== undefined,
        seen: seenBucket(now - chat.lastSeenAt),
        ...(await payer(ctx, chat)),
      });
    }
    return {
      pin: pinned === null ? "none" : "ok",
      pinWhy: await pinWhy(ctx, pinned),
      chats: chats.length,
      homes: counts,
      lending: await lending(ctx, chats),
      owners: pinned === null ? [] : await ownersSee(ctx, pinned, chats),
      ...(keys === true ? { keys: held } : {}),
      ...(wanted !== null ? { matched } : {}),
      ...(latest.length > 0 ? { recent: recentRows } : {}),
    };
  },
});

/**
 * How many chats still borrow a computer, asked before lending ends for everyone (SUPA-367): `lent` have one lent by
 * somebody still in the chat, and in `works` a person of the chat can still use one, `tex.no-group-lending` and all.
 */
async function lending(ctx: QueryCtx, chats: Doc<"textGroups">[]): Promise<{ lent: number; works: number }> {
  const said = { lent: 0, works: 0 };
  for (const chat of chats) {
    const row = await ctx.db.query("texMachineChats").withIndex("by_group", (q) => q.eq("groupKey", chat.groupKey)).first();
    if (row === null) continue;
    let lent = false;
    let works = false;
    for (const person of chat.homeUsers ?? []) {
      lent ||= (await machinesLentTo(ctx, person, chat.groupKey, { started: true })).length > 0;
      works ||= (await machinesLentTo(ctx, person, chat.groupKey)).length > 0;
    }
    if (lent) said.lent += 1;
    if (works) said.works += 1;
  }
  return said;
}

/**
 * What each owner and editor of the pin sees of the homes, as counts (2026-11-02: an owner saw `tex/` empty in the app): how
 * many chats name them among a home's people, how many row names their grants give them in the pin, and how many
 * entries their own listing of `tex` and `tex/groups` returns, as the app's tree asks (`nodesListing.listFolder`).
 */
async function ownersSee(ctx: QueryCtx, pinned: Id<"workspaces">, chats: Doc<"textGroups">[]) {
  // Every role that can change the pin, not only owners: the one who saw `tex/` empty may hold another (2026-11-02).
  const owners = (await ctx.db.query("workspaceMembers").withIndex("by_workspace_user", (q) => q.eq("workspaceId", pinned)).collect()).filter(
    (row) => row.role === "owner" || row.role === "editor",
  );
  const out: Record<string, unknown>[] = [];
  for (const owner of owners.slice(0, 10)) {
    const names = await grantedNamesFor(ctx, pinned, owner.userId);
    const clearance = clearanceOf(scopeForRole(owner.role), names);
    const listed = async (path: string) => {
      try {
        const listing = await listFolderFromNodes(ctx, pinned, path, clearance);
        return listing.entries.length;
      } catch {
        return -1;
      }
    };
    out.push({
      role: owner.role,
      ...(await numberTwins(ctx, owner.userId, chats)),
      inHomeUsers: chats.filter((chat) => (chat.homeUsers ?? []).includes(owner.userId)).length,
      names: names.length,
      tex: await listed("tex"),
      groups: await listed("tex/groups"),
    });
  }
  return out;
}

/**
 * Whether this account's phone number (texted to Tex, or confirmed at sign-in) is also another account's, and how many
 * homes name that other account (2026-11-02: a person in five chats saw none from the account they sign in with).
 * Booleans and counts only.
 */
async function numberTwins(ctx: QueryCtx, userId: Id<"users">, chats: Doc<"textGroups">[]) {
  const user = await ctx.db.get(userId);
  const linked = (await ctx.db.query("phoneLinks").withIndex("by_user", (q) => q.eq("userId", userId)).collect()).map((row) => row.phone);
  const confirmed = user?.phone !== undefined && user.phoneVerificationTime !== undefined ? [user.phone] : [];
  const numbers = [...new Set([...linked, ...confirmed])];
  const others = new Set<Id<"users">>();
  for (const phone of numbers) {
    for (const row of await ctx.db.query("phoneLinks").withIndex("by_phone", (q) => q.eq("phone", phone)).take(5)) {
      if (row.userId !== userId) others.add(row.userId);
    }
    for (const row of await ctx.db.query("users").withIndex("by_phone", (q) => q.eq("phone", phone)).take(5)) {
      if (row._id !== userId && row.phoneVerificationTime !== undefined) others.add(row._id);
    }
  }
  const twinHomes = chats.filter((chat) => (chat.homeUsers ?? []).some((id) => others.has(id))).length;
  return { linkedNumbers: linked.length, confirmedNumber: confirmed.length === 1, numberOnOtherAccounts: others.size, homesNamingThem: twinHomes };
}
