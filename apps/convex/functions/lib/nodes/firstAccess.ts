/**
 * The access a workspace's object opens with (`workspaceObjectsMove.ts` `openNotes`): a new one has no setting on any
 * row, so everything is private to the owners but the sealed chat homes. Every setting after that is made in the object.
 *
 * Somebody with no storage yet may hold rows from before 2027-01-01 (Tex's notes, which `openNotes` carries), and
 * the settings on them go along, so a note they closed stays closed. A grant to an account that is not a member now does
 * not: nothing here takes a grant out of these rows when its person is removed, so it could be one the owner took back.
 *
 * Sent with the rules it renders to, which the object compares with its own before it lets itself write access
 * (`apps/mcp/src/workspaceStore/accessRows.js` `check`).
 */

import type { Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { pinnedContextWorkspace } from "../pinnedContext";
import { getMembership } from "../workspaceAuth";
import { accessStateOf, settingRowsOf, withAccountsHonoured } from "./accessRows";
import { renderAccess, rowsEtag, type AccessRow, type Audience, type Grantee } from "./rowAccess";
import { sealsChatHomes, withSealedChats } from "./sealedChats";

export interface FirstAccess {
  rules: Record<Audience, { etag: string; folders: { prefix: string; visibility: string }[]; notes: { path: string; visibility: string }[]; accessVersion: 0 }>;
  access: {
    version: 0;
    rows: { token: string; kind: AccessRow["kind"]; path: string; base?: "private" | "team"; grantees: Grantee[] }[];
    pending: [];
    /** `accounts` grants are honoured here: the pinned workspace. */
    accounts: boolean;
    /** The chat homes are sealed here (`withSealedChats`). */
    sealsChats: boolean;
    /**
     * Where the homes are sealed here, each home's chat key by its words, so the object places a new note in a home in
     * that chat's Tex object as `texHome.ts` `chatKeyOfHome` does, without asking (2026-11-20, Dev2: no note save needs
     * Convex). Words two chats share are left out, as `chatKeyOfHome` answers none for them.
     */
    chatHomes?: Record<string, string>;
    /** What the object still reads: no move is made part way, and whether every grant says who gave it and when. */
    moving: 0;
    granters: boolean;
    dated: boolean;
  };
}

/** The rows with every account grant to somebody who is not a member taken out. */
async function membersOnly(ctx: QueryCtx, workspaceId: Id<"workspaces">, rows: AccessRow[]): Promise<AccessRow[]> {
  const named = new Set(rows.flatMap((row) => row.grantees.filter((grantee) => grantee.kind === "user").map((grantee) => grantee.id)));
  const gone = new Set<string>();
  for (const id of named) {
    const userId = ctx.db.normalizeId("users", id);
    if (userId === null || (await getMembership(ctx, workspaceId, userId)) === null) gone.add(id);
  }
  if (gone.size === 0) return rows;
  return rows.map((row) => {
    const grantees = row.grantees.filter((grantee) => grantee.kind !== "user" || !gone.has(grantee.id));
    // A list that named only them kept everyone else out: closed, never left to open like its folder.
    return { ...row, grantees, ...(row.base === undefined && grantees.length === 0 ? { base: "private" as const } : {}) };
  });
}

export async function firstAccess(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<FirstAccess> {
  const state = await accessStateOf(ctx, workspaceId);
  const settings = await membersOnly(ctx, workspaceId, await settingRowsOf(ctx, workspaceId, state));
  const rows = await withSealedChats(ctx, workspaceId, await withAccountsHonoured(ctx, workspaceId, settings));
  const rendered = (audience: Audience) => {
    const { rules, overrides } = renderAccess(rows, audience);
    const folders = rules.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis as string }));
    const notes = [...overrides].map(([path, visibility]) => ({ path, visibility: visibility as string }));
    return { etag: `${rowsEtag(folders, notes)}.0`, folders, notes, accessVersion: 0 as const };
  };
  const sealsChats = await sealsChatHomes(ctx, workspaceId);
  return {
    rules: { member: rendered("member"), guest: rendered("guest") },
    access: {
      version: 0,
      rows: settings.map(({ noteId, kind, path, base, grantees }) => ({ token: noteId, kind, path, ...(base === undefined ? {} : { base }), grantees })),
      pending: [],
      accounts: (await pinnedContextWorkspace(ctx))?._id === workspaceId,
      sealsChats,
      ...(sealsChats ? { chatHomes: await chatHomeKeys(ctx) } : {}),
      moving: 0,
      granters: state?.snapshot === undefined || state.snapshotGranters === true,
      dated: state?.snapshot === undefined || state.snapshotDates === true,
    },
  };
}

/** The most homes one set names: the object refuses a set naming more (`accessRows.js` `MAX_CHAT_HOMES`). */
const CHAT_HOMES_SENT = 20_000;
const HOME_WORDS = /^[a-z]+(?:-[a-z]+){2}$/;
const CHAT_KEY = /^[0-9a-f]{64}$/;

/** Every chat home's key by its words, as `chatKeyOfHome` would answer each: words two chats name answer none. */
export async function chatHomeKeys(ctx: QueryCtx): Promise<Record<string, string>> {
  const chats = await ctx.db
    .query("textGroups")
    .withIndex("by_home_words", (q) => q.gt("homeWords", ""))
    .take(CHAT_HOMES_SENT + 1);
  // More than the object takes: none, so every home is asked of the control plane, as before.
  if (chats.length > CHAT_HOMES_SENT) return {};
  const keys = new Map<string, string | null>();
  for (const chat of chats) {
    const words = chat.homeWords;
    if (typeof words !== "string" || !HOME_WORDS.test(words) || !CHAT_KEY.test(chat.groupKey)) continue;
    keys.set(words, keys.has(words) ? null : chat.groupKey);
  }
  return Object.fromEntries([...keys].filter((entry): entry is [string, string] => entry[1] !== null));
}
