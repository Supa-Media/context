/**
 * The Lab's "Shared with developers" chats (Dev2, 2026-11-16: "an easy, reliable way for someone to share their chat
 * history and future chats with developers ... go to the Lab and see a new category, shared with developers, click
 * through histories, replay things and debug issues"; decision `docs/decisions/texting-assistant.md`).
 *
 * Built on the one yes that already exists, never a second switch: Settings → Feedback "Share finished Tex
 * conversations", or texting Tex "share my chats with the devs", which Tex's Worker keeps and sends with each read.
 * Turning it off deletes it, and the chat leaves this list on the next read, past and future texts alike.
 *
 *  - A person's 1:1 is listed while they say yes.
 *  - A group chat is listed only when everybody in it has said yes or is on the team, and at least one said yes: the
 *    rule self-review keeps a group's words by (decided in Tex's Worker). One person who has not said yes
 *    keeps the whole chat out.
 *  - The caller's own chats are not here: they are under "Your account".
 *
 * What a developer gets is the chat's history file, read only, through the Lab (`labSandbox/shared.js`, and `labWho.ts` `shared` for the Lab in Tex's Worker). No test text runs
 * on a shared chat, since a turn would read the person's notes afresh, which their yes never covered.
 */

import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { onTheTeam } from "../texReviews";
import { handleFor } from "../texPage";
import { personalWorkspaceOf } from "../textLinks";
import { pinnedContextWorkspace } from "./pinnedContext";

/** Yeses read at once, and group chats scanned (no index on `homeUsers`, as the Tex page scans them). */
const MAX_SHARERS = 500;
const CHAT_SCAN = 2000;
export const MAX_SHARED_CHATS = 200;

/** A 1:1's key in the Lab: `u:` and the person's id, never confused with a group's 64-hex key or "me". */
export const SHARED_ONE = /^u:[a-z0-9]{1,64}$/;
/** A group chat's key: 64 hex. */
const GROUP_KEY = /^[0-9a-f]{64}$/;

export type SharedChat = {
  /** `u:<userId>` for a 1:1, the group's key for a group chat. */
  key: string;
  kind: "1:1" | "group";
  name: string;
  /** Who said yes, by handle: the 1:1's person, or a group's people who did. */
  sharedBy: string[];
  sharedAt: number;
  /** When a dev share ends (`DevShare.until`); absent for the standing review yes. */
  until?: number;
  people: number;
  /** Where the chat's history file lives (`agent/ledger.js` `ledgerFor`). */
  owner: { person: string } | { chat: string };
  lastAt: number | null;
};

/** A yes as Tex's Worker keeps it (`TexLabData` `texReviews.sharers`): the person's id and when they said it. */
export type Sharer = { userId: string; sharedAt: number };

/**
 * Every chat shared with the developers, newest yes or activity first, the caller's own left out, counted from `said`:
 * the yeses Tex's Worker keeps (the Tex/Context split, 2026-11-30). None sent lists nothing.
 */
export async function sharedChats(ctx: QueryCtx, callerId: Id<"users">, said: Sharer[] = []): Promise<SharedChat[]> {
  const yeses = said.slice(0, MAX_SHARERS).flatMap(({ userId, sharedAt }) => {
    const id = ctx.db.normalizeId("users", userId);
    return id === null ? [] : [{ userId: id, sharedAt }];
  });
  const yesAt = new Map<Id<"users">, number>();
  for (const row of yeses) yesAt.set(row.userId, Math.min(yesAt.get(row.userId) ?? Infinity, row.sharedAt));
  if (yesAt.size === 0) return [];
  const pinned = (await pinnedContextWorkspace(ctx))?._id ?? null;
  const handles = new Map<Id<"users">, Promise<string>>();
  const handle = (id: Id<"users">) => {
    let h = handles.get(id);
    if (h === undefined) handles.set(id, (h = handleFor(ctx, id)));
    return h;
  };

  const out: SharedChat[] = [];
  for (const [userId, sharedAt] of yesAt) {
    if (userId === callerId) continue;
    const workspaceId = await personalWorkspaceOf(ctx, userId);
    if (workspaceId === null) continue;
    const name = (await handle(userId)) || "Someone";
    out.push({ key: `u:${userId}`, kind: "1:1", name: `@${name}`, sharedBy: [name], sharedAt, people: 1, owner: { person: workspaceId }, lastAt: null });
  }

  const allowed = new Map<Id<"users">, boolean>();
  const counts = async (id: Id<"users">) => {
    let ok = allowed.get(id);
    if (ok === undefined) allowed.set(id, (ok = yesAt.has(id) || (await onTheTeam(ctx, pinned, id))));
    return ok;
  };
  for (const group of await ctx.db.query("textGroups").take(CHAT_SCAN)) {
    const people = [...new Set(group.homeUsers ?? [])];
    if (people.length === 0 || people.includes(callerId)) continue;
    const said = people.filter((id) => yesAt.has(id));
    if (said.length === 0) continue;
    let everyone = true;
    for (const id of people) if (!(await counts(id))) everyone = false;
    if (!everyone) continue;
    const names = await Promise.all(people.map(async (id) => (await handle(id)) || "someone"));
    out.push({
      key: group.groupKey,
      kind: "group",
      name: group.chatName ?? names.map((n) => "@" + n).slice(0, 3).join(", ") + (names.length > 3 ? ` +${names.length - 3}` : ""),
      sharedBy: await Promise.all(said.map(async (id) => (await handle(id)) || "someone")),
      sharedAt: Math.max(...said.map((id) => yesAt.get(id) ?? 0)),
      people: people.length,
      owner: { chat: group.groupKey },
      lastAt: group.lastSeenAt ?? null,
    });
  }
  return out.sort((a, b) => Math.max(b.lastAt ?? 0, b.sharedAt) - Math.max(a.lastAt ?? 0, a.sharedAt)).slice(0, MAX_SHARED_CHATS);
}

/**
 * Each person in one group chat with an account, by id, handle ("someone" without one) and whether they are on the
 * team, for Tex's Worker to count its own yeses against: whether the chat is in the Lab's "Shared with developers"
 * list, by the same rule as `sharedChats`, for its own turn to be told (Dev2, 2026-11-17). People with no account are
 * not in `homeUsers` and are never counted.
 */
export type DevPerson = { userId: Id<"users">; name: string; team: boolean };

export async function devShareOf(ctx: QueryCtx, group: Pick<Doc<"textGroups">, "homeUsers">): Promise<{ devPeople: DevPerson[] }> {
  const people = [...new Set(group.homeUsers ?? [])].slice(0, 64);
  const pinned = people.length === 0 ? null : (await pinnedContextWorkspace(ctx))?._id ?? null;
  // Asked side by side: this runs on every group turn's answer.
  const devPeople = await Promise.all(
    people.map(async (userId) => {
      const [handle, team] = await Promise.all([handleFor(ctx, userId), onTheTeam(ctx, pinned, userId)]);
      return { userId, name: handle || "someone", team };
    }),
  );
  return { devPeople };
}

/**
 * A chat shared with the developers for a while, as Tex's Worker keeps it (`texDevShares`, Steve Jobs's chat sharing,
 * signed off 2026-12-02): `key` is `u:<userId>` for a 1:1 or the group's key, `sharedAt` when it started (its first
 * readable text), `until` when it ends (seven days on). Tex's Worker sends only shares that are live now: a 1:1 its
 * person said yes to, or a group every member said yes to, team or not. When Tex sends them, they are the whole list:
 * the standing review yes (`said`) and the team rule list nothing.
 */
export type DevShare = { key: string; sharedAt: number; until: number };

/** The shares Tex sent, live at `now`, as the Lab lists them; one that names nobody here is left out. */
export async function devSharedChats(ctx: QueryCtx, shares: DevShare[], now: number = Date.now()): Promise<SharedChat[]> {
  const out: SharedChat[] = [];
  for (const share of shares.slice(0, MAX_SHARED_CHATS)) {
    if (!(share.until > now) || !(share.sharedAt <= now)) continue;
    if (SHARED_ONE.test(share.key)) {
      const userId = ctx.db.normalizeId("users", share.key.slice(2));
      if (userId === null) continue;
      const workspaceId = await personalWorkspaceOf(ctx, userId);
      if (workspaceId === null) continue;
      const name = (await handleFor(ctx, userId)) || "Someone";
      out.push({ key: share.key, kind: "1:1", name: `@${name}`, sharedBy: [name], sharedAt: share.sharedAt, until: share.until, people: 1, owner: { person: workspaceId }, lastAt: null });
      continue;
    }
    if (!GROUP_KEY.test(share.key)) continue;
    const group = await ctx.db.query("textGroups").withIndex("by_key", (q) => q.eq("groupKey", share.key)).first();
    if (group === null) continue;
    const people = [...new Set(group.homeUsers ?? [])];
    const names = await Promise.all(people.map(async (id) => (await handleFor(ctx, id)) || "someone"));
    out.push({
      key: group.groupKey,
      kind: "group",
      name: group.chatName ?? (names.length === 0 ? "Group chat" : names.map((n) => "@" + n).slice(0, 3).join(", ") + (names.length > 3 ? ` +${names.length - 3}` : "")),
      sharedBy: names,
      sharedAt: share.sharedAt,
      until: share.until,
      people: Math.max(1, people.length),
      owner: { chat: group.groupKey },
      lastAt: group.lastSeenAt ?? null,
    });
  }
  return out.sort((a, b) => b.sharedAt - a.sharedAt);
}

/**
 * The caller's own group chats, for the Lab's test-chat picker (plan `tex-test-chats` step 5): the groups they are in,
 * by key, name and how many people, newest first. Only their own; nothing else is named.
 */
export async function ownGroupChats(ctx: QueryCtx, callerId: Id<"users">): Promise<Array<{ key: string; name: string; people: number }>> {
  const mine = (await ctx.db.query("textGroups").take(CHAT_SCAN)).filter((group) => (group.homeUsers ?? []).includes(callerId));
  return mine
    .sort((a, b) => (b.lastSeenAt ?? 0) - (a.lastSeenAt ?? 0))
    .slice(0, MAX_SHARED_CHATS)
    .map((group) => ({ key: group.groupKey, name: group.chatName ?? "Group chat", people: Math.max(1, new Set(group.homeUsers ?? []).size) }));
}

/** A Tex chat's history owner, as the Lab names one (`SharedChat.owner`). */
export type LabOwner = { person?: string; chat?: string };


/**
 * Whether a developer's Lab reaches one history owner: exactly the chats the Lab page shows them (`labWho.page` and
 * `labWho.shared`), so the gateway's read-only Lab ledger door (`apps/mcp/src/tools/texLabLedger.js`) opens no other.
 * Their own 1:1 (their personal workspace), a group chat they are in, or a chat in their "Shared with developers"
 * list. Anything else, and any owner that names both or neither, is no. `said`: Tex's own yeses, as `sharedChats`.
 */
export async function labReaches(ctx: QueryCtx, callerId: Id<"users">, owner: LabOwner, said: Sharer[] = [], shares?: DevShare[]): Promise<boolean> {
  const person = typeof owner.person === "string" ? owner.person : null;
  const chat = typeof owner.chat === "string" ? owner.chat : null;
  if ((person === null) === (chat === null)) return false;
  if (person !== null && (await personalWorkspaceOf(ctx, callerId)) === person) return true;
  if (chat !== null) {
    if (!GROUP_KEY.test(chat)) return false;
    // A group the developer is in holds other people's words: once Tex sends its dev shares, it is read only while
    // shared, on every member's yes, like any other group (Steve Jobs, 2026-12-02). Their own 1:1 above stays theirs.
    if (shares === undefined) {
      const mine = (await ctx.db.query("textGroups").take(CHAT_SCAN)).some((group) => group.groupKey === chat && (group.homeUsers ?? []).includes(callerId));
      if (mine) return true;
    }
  }
  // Tex's live dev shares, when it sent them, are the whole list (`devSharedChats`).
  const shared = shares !== undefined ? await devSharedChats(ctx, shares) : await sharedChats(ctx, callerId, said);
  return shared.some((c) => (person !== null ? "person" in c.owner && c.owner.person === person : "chat" in c.owner && c.owner.chat === chat));
}
