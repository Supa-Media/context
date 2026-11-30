/**
 * How many group chat notes are kept outside the pinned workspace, and how many people they were open to before the
 * seal (Sayo and Patrick, 2026-11-30; `lib/nodes/sealedChats.ts`, `docs/decisions/texting-assistant/chat-homes.md`).
 *
 * Before homes, a chat bound to a workspace kept its memory (`tex/groups/chat-<12 hex>.md`), its voice
 * (`tex/groups/voice-<12 hex>.md`) and that workspace's one playbook (`tex/groups/playbook.md`) there. The seal now
 * closes `tex/groups` in every workspace. This says how much that closed, and what the move into homes has to carry:
 *
 *  - `notes`: live rows beneath `tex/groups/` outside the pin, by kind (memory, voice, playbook, other);
 *  - `owned`: memory and voice notes whose hash is one chat's key (`chat-<first 12 hex of sha256(groupKey)>`), and of
 *    those, how many chats have a home to move them into; the rest are `unowned` (named by a chat's people, a chat
 *    since gone, or not a chat's at all), and stay sealed with no reader;
 *  - `lostReaders`: for each note, the workspace's members who are not among its chat's people (all of them for an
 *    unowned note or a playbook), summed, and `lostAccounts`, the distinct accounts among them: the people the seal
 *    took the note from;
 *  - `chatMembersLost`: chat people who are members there and lose the note until it is moved into their home.
 *
 * Read only. Counts only, never an id, a slug, a path, a name or a key: it is run from the `Chat notes census`
 * workflow, whose log is public.
 */

import { internalQuery, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { pinnedContextWorkspace } from "./lib/pinnedContext";

const ROOT = "tex/groups/";
const MEMORY = /^tex\/groups\/chat-([0-9a-f]{12})\.md$/;
const VOICE = /^tex\/groups\/voice-([0-9a-f]{12})\.md$/;
const PLAYBOOK = "tex/groups/playbook.md";

/** At most this many workspaces are read in one run; the answer says when there were more. */
const MAX_WORKSPACES = 5_000;
/** At most this many rows beneath `tex/groups/` in one workspace. */
const MAX_ROWS = 500;

type Kind = "memory" | "voice" | "playbook" | "other";

export function kindOf(path: string): { kind: Kind; hash: string | null } {
  const memory = MEMORY.exec(path);
  if (memory) return { kind: "memory", hash: memory[1]! };
  const voice = VOICE.exec(path);
  if (voice) return { kind: "voice", hash: voice[1]! };
  return { kind: path === PLAYBOOK ? "playbook" : "other", hash: null };
}

async function keyHash(groupKey: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(groupKey));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 12);
}

async function chatsByHash(ctx: QueryCtx): Promise<Map<string, Doc<"textGroups">>> {
  const out = new Map<string, Doc<"textGroups">>();
  for (const chat of await ctx.db.query("textGroups").collect()) {
    if (typeof chat.groupKey === "string") out.set(await keyHash(chat.groupKey), chat);
  }
  return out;
}

async function liveRowsBeneath(ctx: QueryCtx, workspaceId: Id<"workspaces">) {
  const rows = await ctx.db
    .query("nodes")
    .withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId).gte("path", ROOT).lt("path", `${ROOT}￿`))
    .take(MAX_ROWS + 1);
  return { rows: rows.filter((row) => row.goneAt === undefined && row.kind === "file"), capped: rows.length > MAX_ROWS };
}

export const run = internalQuery({
  args: {},
  handler: async (ctx) => {
    const pinned = (await pinnedContextWorkspace(ctx))?._id ?? null;
    const chats = await chatsByHash(ctx);
    const workspaces = await ctx.db.query("workspaces").take(MAX_WORKSPACES + 1);
    const notes: Record<Kind, number> = { memory: 0, voice: 0, playbook: 0, other: 0 };
    const counts = { workspacesWithNotes: 0, personal: 0, shared: 0, owned: 0, ownedWithHome: 0, unowned: 0, lostReaders: 0, chatMembersLost: 0, cappedWorkspaces: 0 };
    const lost = new Set<Id<"users">>();
    for (const workspace of workspaces.slice(0, MAX_WORKSPACES)) {
      if (workspace._id === pinned) continue;
      const { rows, capped } = await liveRowsBeneath(ctx, workspace._id);
      if (capped) counts.cappedWorkspaces += 1;
      if (rows.length === 0) continue;
      counts.workspacesWithNotes += 1;
      counts[workspace.kind === "personal" ? "personal" : "shared"] += 1;
      const members = (await ctx.db.query("workspaceMembers").withIndex("by_workspace_user", (q) => q.eq("workspaceId", workspace._id)).collect()).map((row) => row.userId);
      for (const row of rows) {
        const { kind, hash } = kindOf(row.path);
        notes[kind] += 1;
        const chat = hash === null ? undefined : chats.get(hash);
        const people = new Set(chat?.homeUsers ?? []);
        if (chat === undefined) {
          if (kind === "memory" || kind === "voice") counts.unowned += 1;
        } else {
          counts.owned += 1;
          if (chat.homeWords !== undefined) counts.ownedWithHome += 1;
        }
        for (const member of members) {
          if (people.has(member)) counts.chatMembersLost += 1;
          else {
            counts.lostReaders += 1;
            lost.add(member);
          }
        }
      }
    }
    return {
      pin: pinned === null ? "none" : "ok",
      workspaces: Math.min(workspaces.length, MAX_WORKSPACES),
      moreWorkspaces: workspaces.length > MAX_WORKSPACES,
      chats: chats.size,
      notes,
      ...counts,
      lostAccounts: lost.size,
    };
  },
});
