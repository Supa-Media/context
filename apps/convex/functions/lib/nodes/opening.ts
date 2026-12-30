/**
 * Who a copy, a move or an archive would newly open something to, by name, asked before anything is written. The app
 * asks it through `nodesAccessObjects.shareListNow` and the gateway through `/gateway/privacy` (op `opening`), so every
 * way of moving something is told the same people.
 *
 * Which settings to compare is `openingPairs` (`apps/mcp/src/privacy/opening.js`), worked out in the workspace object
 * where it serves the tree and over Convex's own rows otherwise. Here each setting becomes the people it reaches, and
 * whoever the new one reaches and the old one didn't is somebody new.
 *
 * `readers` is `null` when nobody new would see anything, and when the caller could not see the place it would go: the copy
 * or move then answers for itself, as it did before. Names go to owners alone, who see every folder's list already.
 * Anybody else, and an owner's AI client that may not act as an owner, is told only that there is somebody (`names:
 * null`), with no number. It is worked out from what the caller can open, so it reads the same whether or not a folder
 * holds something hidden from them.
 *
 * `refused` is the sentence the copy or move would be refused with, so nobody is asked to confirm one that won't be made.
 */

import { v, type Infer } from "convex/values";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx, QueryCtx } from "../../../_generated/server";
import { archiveDestination } from "@context/shared/src/archiveMirror.cjs";
import { openingLeaves, openingPairs } from "../../../../mcp/src/privacy/opening.js";
import { resolveGroupMembers } from "../../groups";
import { archiveRoot } from "../archiveRoots";
import { hashToken } from "../crypto";
import { flagOnFor } from "../featureFlags";
import { ARCHIVE_REFUSALS, CHAT_COPY_NOT_ALLOWED, CHAT_MOVE_NOT_ALLOWED, COPY_INTO_SHARED_FLAG, COPY_NOT_ALLOWED, MOVE_REFUSALS } from "../fileOps/refusals";
import { getMembership } from "../workspaceAuth";
import { accessRowsOf } from "./accessRows";
import { folderJobsOf } from "./folderJobs";
import { objectTreeClient } from "./objectTreeStore";
import { renderAccess } from "./rowAccess";
import { entriesOf, granteeValidator, type Grantee } from "./shareList";

/** The names a notice says before "and N others". */
const NAMED = 3;
const MAX_ITEMS = 500;
const MAX_PEOPLE = 1_000;

const actionValidator = v.union(v.literal("move"), v.literal("copy"), v.literal("archive"));
const itemValidator = v.object({ from: v.string(), to: v.optional(v.string()) });
const settingValidator = v.object({
  base: v.union(v.literal("private"), v.literal("team"), v.null()),
  grantees: v.array(v.object({ kind: granteeValidator.fields.kind, id: v.string(), role: v.optional(granteeValidator.fields.role) })),
  at: v.union(v.string(), v.null()),
  sealed: v.boolean(),
});
const pairValidator = v.object({
  was: settingValidator,
  there: settingValidator,
  refused: v.optional(v.union(v.literal("copy"), v.literal("move"), v.literal("archive"), v.literal("chatCopy"), v.literal("chatMove"))),
  viewersRefused: v.optional(v.boolean()),
  kept: v.optional(v.boolean()),
});
/** What the comparison answers (`openingPairs`, `openingLeaves`). */
const comparedValidator = v.object({
  pairs: v.array(pairValidator),
  leaves: v.array(v.object({ path: v.string(), setting: settingValidator })),
});
const REFUSALS = {
  copy: COPY_NOT_ALLOWED,
  move: MOVE_REFUSALS.MOVE_NOT_ALLOWED,
  archive: ARCHIVE_REFUSALS.MOVE_NOT_ALLOWED,
  chatCopy: CHAT_COPY_NOT_ALLOWED,
  chatMove: CHAT_MOVE_NOT_ALLOWED,
} as const;
type Setting = Infer<typeof settingValidator>;
type Compared = Infer<typeof comparedValidator>;

/** `items`: each thing and where it would go; an archive's place is worked out here. */
export const openingArgs = v.object({
  action: actionValidator,
  items: v.array(itemValidator),
  /** For an Undo: the `before` its move was answered with. The same people again are nobody new. */
  before: v.optional(v.string()),
});
export const openingPeopleArgs = v.object({
  userId: v.id("users"),
  action: actionValidator,
  items: v.array(itemValidator),
  before: v.optional(v.string()),
  /** An owner's connection that may not act as one: answered as an editor, as its move is judged. */
  asEditor: v.optional(v.boolean()),
  /** What the workspace object answered, or absent where Convex's rows must. */
  compared: v.optional(comparedValidator),
});

export const openingValidator = v.object({
  readers: v.union(
    v.null(),
    v.object({
      /** It would go into a group chat's folder, and everyone in that chat would see it. */
      chat: v.boolean(),
      /** Up to three of the people and groups it would newly open to, or `null` where they aren't said. */
      names: v.union(v.array(v.string()), v.null()),
      /** How many more people there are. */
      others: v.number(),
      /** Each of them would open everything in it, not only some. */
      all: v.boolean(),
      /**
       * The folder these leave, where it isn't open to the whole team; `folder` is null for several. Null altogether
       * where nothing is left, or one of the folders is hidden from the caller.
       */
      leaves: v.union(v.null(), v.object({ folder: v.union(v.string(), v.null()) })),
    }),
  ),
  /** What the copy or move would be refused with. */
  refused: v.optional(v.string()),
  /** An owner's copy of one thing will be private to owners, where some of the team can't open the original. */
  kept: v.optional(v.boolean()),
  /** For an owner: what `readers` stands for, so a list changed while they read the notice is asked about again. */
  seen: v.optional(v.string()),
  /** For an owner: who can open it now, for the Undo. */
  before: v.optional(v.string()),
});
export type Opening = Infer<typeof openingValidator>;

type Asked = Infer<typeof openingArgs> & { workspaceId: Id<"workspaces">; userId: Id<"users">; asEditor?: boolean };

/** The object's own comparison, or `undefined` where Convex's rows must answer. */
async function comparedByObject(ctx: ActionCtx, { workspaceId, action, items, owner }: Asked & { owner: boolean }): Promise<Compared | undefined> {
  try {
    const client = await objectTreeClient(ctx, workspaceId);
    const answer = (await client?.shares.opening({ action, items, owner })) as ({ served?: boolean } & Partial<Compared>) | undefined;
    return answer?.served === true && Array.isArray(answer.pairs) && Array.isArray(answer.leaves) ? { pairs: answer.pairs, leaves: answer.leaves } : undefined;
  } catch {
    // An older gateway, or one that can't be reached.
    return undefined;
  }
}

/** Who `asked` would newly open something to, or `null` for a question that names nothing to answer. Nothing is written. */
export async function openingFor(ctx: ActionCtx, asked: Asked): Promise<Opening | null> {
  const { workspaceId, userId, action, items, before, asEditor = false } = asked;
  if (items.length === 0 || items.length > MAX_ITEMS) return null;
  if (action !== "archive" && items.some((item) => item.to === undefined)) return null;
  const role = await ctx.runQuery(internal.functions.files.authorizeFileAccess, { actorUserId: userId, workspaceId, minimum: "member" });
  const compared = await comparedByObject(ctx, { ...asked, owner: role.role === "owner" && !asEditor });
  return (await ctx.runQuery(internal.functions.nodesAccessObjects.shareEntries, {
    workspaceId,
    grantees: [],
    opening: { userId, action, items, asEditor, ...(before === undefined ? {} : { before }), ...(compared === undefined ? {} : { compared }) },
  })) as Opening | null;
}

/** The same comparison over Convex's own rows. */
async function comparedByRows(ctx: QueryCtx, workspaceId: Id<"workspaces">, action: Asked["action"], items: Asked["items"], owner: boolean): Promise<Compared> {
  const rows = await accessRowsOf(ctx, workspaceId);
  let placed = items as { from: string; to: string }[];
  if (action === "archive") {
    const root = (await folderJobsOf(ctx.db, workspaceId)).jobs.archive ?? archiveRoot(renderAccess(rows, "member").rules);
    if (root === null || root === undefined) return { pairs: [], leaves: [] };
    placed = items.map(({ from }) => ({ from, to: archiveDestination(root, from) }));
  }
  return { pairs: openingPairs(rows, { action, items: placed, owner }), leaves: openingLeaves(rows, { action, items: placed }) } as Compared;
}

/** Each person a setting reaches besides the owners, by a key two settings share for one person: an account, or an address. */
async function peopleOf(ctx: QueryCtx, workspaceId: Id<"workspaces">, setting: Setting): Promise<Map<string, Grantee>> {
  const out = new Map<string, Grantee>();
  const account = (id: string) => out.set(`user:${id}`, { kind: "user", id, role: "view" });
  const members = async () => {
    const rows = await ctx.db.query("workspaceMembers").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).take(MAX_PEOPLE);
    for (const row of rows) account(row.userId);
  };
  for (const { kind, id } of setting.grantees) {
    if (kind === "user") account(id);
    else if (kind === "members") await members();
    else if (kind === "accounts") out.set("accounts", { kind, id, role: "view" });
    else if (kind === "group") {
      const groupId = ctx.db.normalizeId("workspaceGroups", id);
      const group = groupId === null ? null : await ctx.db.get(groupId);
      if (group !== null && group.workspaceId === workspaceId) for (const userId of await resolveGroupMembers(ctx, workspaceId, group._id)) account(userId);
    } else {
      // An address and the account that holds it are one person; what is shown is what the owner typed.
      const email = id.trim().toLowerCase();
      const holder = await ctx.db.query("users").withIndex("by_email", (q) => q.eq("email", email)).first();
      const key = holder === null ? `email:${email}` : `user:${holder._id}`;
      if (!out.has(key)) out.set(key, { kind: "email", id: email, role: "view" });
    }
  }
  if (setting.base === "team") await members();
  return out;
}

type People = Map<string, Grantee>;
const NOBODY: Opening = { readers: null };

/** One string for who opens what, the same for the same people whatever the folders are called. */
const printOf = async (workspaceId: string, people: readonly People[]) =>
  await hashToken([workspaceId, ...new Set(people.map((one) => [...one.keys()].sort().join(",")))].sort().join("\n"));

/** The people behind the comparison, for the one who asked. */
export async function openingOf(
  ctx: QueryCtx,
  { workspaceId, userId, action, items, before, asEditor, compared }: Infer<typeof openingPeopleArgs> & { workspaceId: Id<"workspaces"> },
): Promise<Opening> {
  const workspace = await ctx.db.get(workspaceId);
  const membership = await getMembership(ctx, workspaceId, userId);
  // A plain member copies and moves nothing, and is told so when they try.
  if (workspace === null || membership === null || membership.role === "member") return NOBODY;
  const owner = membership.role === "owner" && asEditor !== true;
  const me = `user:${userId}`;
  // A copy into a folder shared by a list is only for owners while the flag is off (`copyAccess.ts`).
  const mayAdd = owner || action !== "copy" || (await flagOnFor(ctx, userId, COPY_INTO_SHARED_FLAG));
  const judged: { was: People; there: People; to: Setting; kept: boolean }[] = [];
  let refused: string | undefined;
  const { pairs, leaves } = compared ?? (await comparedByRows(ctx, workspaceId, action, items, owner));
  for (const pair of pairs) {
    const was = await peopleOf(ctx, workspaceId, pair.was);
    // Something the caller can't open is never spoken of.
    if (!was.has(me) && (pair.was.sealed || !owner)) continue;
    const there = pair.there === pair.was ? was : await peopleOf(ctx, workspaceId, pair.there);
    // Nor a place they can't open, or may not add to: the copy or move answers that it is not there.
    if (!there.has(me) && (pair.there.sealed || !owner)) return NOBODY;
    if (!mayAdd && pair.there.base !== "team") return NOBODY;
    if (pair.refused !== undefined) refused ??= REFUSALS[pair.refused];
    if (pair.viewersRefused === true && !(await peopleOf(ctx, workspaceId, { ...pair.was, grantees: pair.was.grantees.filter(({ role }) => role === "edit") })).has(me)) {
      refused ??= (action === "archive" ? ARCHIVE_REFUSALS : MOVE_REFUSALS).MOVE_VIEW_ONLY;
    }
    judged.push({ was, there, to: pair.there, kept: pair.kept === true });
  }
  if (refused !== undefined) return { readers: null, refused };
  const held = owner ? { before: await printOf(workspaceId, judged.map((one) => one.was)) } : {};
  if (owner && before !== undefined && before === (await printOf(workspaceId, judged.map((one) => one.there)))) return { readers: null, ...held };

  // An owner opens everything already, except in a chat's folder.
  const owners = new Set((await ctx.db.query("workspaceMembers").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).take(MAX_PEOPLE)).filter((row) => row.role === "owner").map((row) => `user:${row.userId}`));
  const opens = (people: People, key: string, sealed: boolean) => people.has(key) || people.has("accounts") || (!sealed && owners.has(key));
  const fresh: People = new Map();
  let chat = false;
  for (const { was, there, to } of judged) {
    for (const [key, person] of there) {
      if (key === me || opens(was, key, false)) continue;
      fresh.set(key, person);
      chat ||= to.sealed;
    }
  }
  if (fresh.size === 0) {
    const kept = owner && items.length === 1 && judged.length > 0 && judged.every((one) => one.kept);
    const team = kept ? await peopleOf(ctx, workspaceId, { base: "team", grantees: [], at: null, sealed: false }) : new Map<string, Grantee>();
    const without = judged.some(({ was }) => [...team.keys()].some((key) => !opens(was, key, false)));
    return { readers: null, ...held, ...(without ? { kept: true } : {}) };
  }
  const all = judged.every(({ there, to }) => [...fresh.keys()].every((key) => opens(there, key, to.sealed)));
  const left = await leftFor(ctx, workspaceId, leaves, owner ? null : me);
  if (chat || !owner) return { readers: { chat, names: null, others: 0, all, leaves: left }, ...held };

  const shown = await shownFor(ctx, workspaceId, fresh, judged.map((one) => one.to), me, owners);
  const first = shown.slice(0, NAMED);
  const names: string[] = [];
  for (const { entry } of first) {
    const [said] = await entriesOf(ctx, workspace, [entry]);
    names.push(said === undefined ? "Someone" : said.kind === "email" ? said.email : said.kind === "accounts" ? "All Context users" : said.kind === "members" ? "Everyone in this workspace" : said.label);
  }
  const others = shown.slice(NAMED).reduce((sum, one) => sum + one.people, 0);
  const readers = { chat, names, others, all, leaves: left };
  return { readers, ...held, seen: await hashToken([workspaceId, String(all), ...[...fresh.keys()].sort()].join("\n")) };
}

/** What the notice says these leave. `viewer` is null for an owner, who sees every folder but a group chat's. */
async function leftFor(ctx: QueryCtx, workspaceId: Id<"workspaces">, leaves: Compared["leaves"], viewer: string | null): Promise<{ folder: string | null } | null> {
  if (leaves.every(({ setting }) => setting.base === "team")) return null;
  for (const { setting } of leaves) {
    if (setting.sealed || (viewer !== null && !(await peopleOf(ctx, workspaceId, setting)).has(viewer))) return null;
  }
  return { folder: leaves.length === 1 ? leaves[0]!.path : null };
}

/** Who is new, as they are named: a group by its name where all of it is new, and everybody else one by one. */
async function shownFor(ctx: QueryCtx, workspaceId: Id<"workspaces">, fresh: People, places: readonly Setting[], me: string, owners: ReadonlySet<string>) {
  const left = new Map(fresh);
  const shown: { entry: Grantee; people: number }[] = [];
  const groups = new Map(places.flatMap(({ base, grantees }) => [...grantees, ...(base === "team" ? [{ kind: "members" as const, id: "members" }] : [])]).filter(({ kind }) => kind === "group" || kind === "members").map((one) => [`${one.kind}:${one.id}`, one]));
  for (const { kind, id } of groups.values()) {
    const keys = [...(await peopleOf(ctx, workspaceId, { base: null, grantees: [{ kind, id }], at: null, sealed: false })).keys()].filter((key) => key !== me && !owners.has(key));
    if (keys.length === 0 || !keys.every((key) => fresh.has(key))) continue;
    const people = keys.filter((key) => left.delete(key)).length;
    if (people > 0) shown.push({ entry: { kind, id, role: "view" }, people });
  }
  return [...shown, ...[...left.values()].map((entry) => ({ entry, people: 1 }))];
}
