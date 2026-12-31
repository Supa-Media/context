/**
 * A GROUP CHAT'S NOTES ARE ITS PEOPLE'S ALONE, IN EVERY WORKSPACE (Sayo, 2026-11-30; `lib/nodes/sealedChats.ts`).
 *
 * Before homes, a chat bound to a shared workspace kept its memory (`tex/groups/chat-<12 hex>.md`), its voice
 * (`tex/groups/voice-<12 hex>.md`) and that workspace's one playbook (`tex/groups/playbook.md`) under `tex/groups/`
 * of that workspace. The seal was drawn only in the pinned workspace, so there the folder was an ordinary one: every
 * member read every chat's history, and every other chat bound there read it through its `team` reach.
 *
 * Tess's case: one workspace with a CEO chat and a staff chat bound to it.
 *  (a) A staff-chat member who is not in the CEO chat cannot read the CEO chat's note.
 *  (b) The staff chat's own turn (its `team` reach, no names) never reads the CEO chat's notes or history.
 *  (c) Nor can anyone else in the workspace, an owner included: not by read, listing, search, the audit trail or an
 *      access change, and no answer tells them such a note exists.
 *
 * Every value here is fake. This repository is public.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named test observed failing, reverted.
 *
 *  1. `withSealedChats` returning the rows as they are outside the pin (the code on main). → every (a), (b) and (c)
 *     test fails.
 *  2. `sealedChange` asking `sealsChatHomes` again. → "nor change who may see them" fails.
 *  3. `listEvents` skipping only in the pin again (`functions/audit.ts`). → "nor its line in the audit trail" fails.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { setAccessRow } from "../functions/lib/nodes/setAccess";
import { recordAudit } from "../functions/lib/audit";
import { memoryS3 } from "./storeStub.helpers";
import { addMember, asUser, captureError, copyTree, createUser, createWorkspace, errorCode, seedStorageBinding, setupTest, type TestConvex } from "./fixtures.helpers";
import { indexBucket } from "./blendedSearch.helpers";

vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const BUCKET = "kiln-co-notes";
/** In every chat note and nowhere else, so a search that finds it found a chat. */
const CEO_WORD = "zzqceoword";
const CEO_MEMORY = "tex/groups/chat-aaaaaaaaaaaa.md";
const CEO_VOICE = "tex/groups/voice-aaaaaaaaaaaa.md";
const STAFF_MEMORY = "tex/groups/chat-bbbbbbbbbbbb.md";
const PLAYBOOK = "tex/groups/playbook.md";
const CHAT_NOTES = [CEO_MEMORY, CEO_VOICE, STAFF_MEMORY, PLAYBOOK];
/** An ordinary team note, which everyone here still reads. */
const GUIDE = "guides/start.md";

interface World {
  t: TestConvex;
  ws: Id<"workspaces">;
  owner: Id<"users">;
  /** In the CEO chat. */
  ceo: Id<"users">;
  /** In the staff chat, not the CEO chat. */
  staffer: Id<"users">;
  /** A member in neither chat. */
  outsider: Id<"users">;
}

async function world(): Promise<World> {
  const t = setupTest();
  const owner = await createUser(t, "owner@example.invalid");
  const ws = await createWorkspace(t, owner, "kiln-co", { kind: "shared", displayName: "Kiln Co" });
  const ceo = await createUser(t, "ceo@example.invalid");
  const staffer = await createUser(t, "staffer@example.invalid");
  const outsider = await createUser(t, "outsider@example.invalid");
  for (const [user, role] of [[ceo, "editor"], [staffer, "member"], [outsider, "member"]] as const) await addMember(t, ws, user, role, owner);

  const backend = memoryS3(BUCKET);
  backend.seed("index.md", "# Kiln Co\n");
  backend.seed(GUIDE, `# Start\n\n${CEO_WORD} is not a secret here.\n`);
  backend.seed(CEO_MEMORY, `# Tex's memory of this group chat\n\nThe board meets on Friday. ${CEO_WORD}\n`);
  backend.seed(CEO_VOICE, `- short answers ${CEO_WORD}\n`);
  backend.seed(STAFF_MEMORY, `# Tex's memory of this group chat\n\nRota swap. ${CEO_WORD}\n`);
  backend.seed(PLAYBOOK, `# Playbook\n\nInvoices on Mondays. ${CEO_WORD}\n`);
  vi.stubGlobal("fetch", backend.fetchImpl);
  await seedStorageBinding(t, { workspaceId: ws, boundBy: owner, bucket: BUCKET });
  await copyTree(t, ws);
  await t.run(async (ctx) => {
    const flags = { accessSource: "rows" as const, privacyAuthority: true };
    const migration = await ctx.db.query("nodeMigration").first();
    if (migration === null) await ctx.db.insert("nodeMigration", { paused: false, updatedAt: 1, ...flags });
    else await ctx.db.patch(migration._id, flags);
    const privacy = await ctx.db.query("nodePrivacy").withIndex("by_workspace", (q) => q.eq("workspaceId", ws)).first();
    const authority = { etag: "e1", invalid: false, folders: [], notes: [] };
    if (privacy === null) await ctx.db.insert("nodePrivacy", { workspaceId: ws, observedAt: 1, ...authority });
    else await ctx.db.patch(privacy._id, authority);
  });
  // `tex` open to the team, as a workspace that never set it reads; the seal must win over it.
  const opened = await t.run(async (ctx) =>
    await setAccessRow(ctx as unknown as MutationCtx, { workspaceId: ws, path: "guides", base: "team", grantees: [], actor: { userId: owner, role: "owner" } }),
  );
  if (!opened.ok) throw new Error(`setAccessRow refused: ${opened.code}`);
  return { t, ws, owner, ceo, staffer, outsider };
}

async function clearance(w: World, userId: Id<"users">) {
  return await w.t.query(internal.functions.files.authorizeFileAccess, { actorUserId: userId, workspaceId: w.ws, minimum: "member" });
}

async function op(w: World, scope: "private" | "team", grantedNames: string[] | undefined, operation: Record<string, unknown>) {
  return await w.t.action(internal.functions.files.runFileOperation, {
    workspaceId: w.ws,
    scope,
    ...(grantedNames === undefined ? {} : { grantedNames }),
    operation: operation as never,
  });
}

async function visible(w: World, scope: "private" | "team", grantedNames: string[] | undefined): Promise<string[]> {
  const seen = await op(w, scope, grantedNames, { kind: "visiblePaths", paths: [...CHAT_NOTES, GUIDE] });
  return seen.kind === "visiblePaths" ? [...seen.paths].sort() : [];
}

async function searched(w: World, scope: "private" | "team", grantedNames: string[] | undefined): Promise<string[]> {
  const found = await op(w, scope, grantedNames, { kind: "search", query: CEO_WORD, refreshOnMiss: true });
  return found.kind === "searchResults" ? found.hits.map((hit) => hit.path) : [];
}

/** Everyone who is not named on a home, each with the clearance their own reads get. */
async function readers(w: World) {
  return {
    "(a) a staff-chat member outside the CEO chat": await clearance(w, w.staffer),
    "(c) a member in neither chat": await clearance(w, w.outsider),
    "(c) a CEO-chat member, since an old note names nobody": await clearance(w, w.ceo),
    "(c) the workspace's owner": await clearance(w, w.owner),
    // A chat's turn reads a shared workspace in its reach at `team`, with no names (`textGroupReach.ts`).
    "(b) the staff chat's own turn": { scope: "team" as const, grantedNames: [] as string[] },
  };
}

describe("a chat's notes in a workspace that keeps no homes", () => {
  test("cannot be read, and the answer is that they do not exist", async () => {
    const w = await world();
    for (const [who, c] of Object.entries(await readers(w))) {
      expect(await visible(w, c.scope, c.grantedNames), who).toEqual([GUIDE]);
      for (const path of CHAT_NOTES) {
        const refused = await captureError(() => op(w, c.scope, c.grantedNames, { kind: "read", path }));
        expect(errorCode(refused), `${who}: ${path}`).toBe("FILE_NOT_FOUND");
      }
    }
  });

  test("are not found by search, from the same index that finds the team's note", async () => {
    const w = await world();
    await indexBucket(w.t, w.ws);
    for (const [who, c] of Object.entries(await readers(w))) {
      const hits = await searched(w, c.scope, c.grantedNames);
      expect(hits, who).toContain(GUIDE);
      for (const path of hits) expect(path.startsWith("tex/groups"), `${who}: ${path}`).toBe(false);
    }
  });

  test("are not in the listing", async () => {
    const w = await world();
    for (const user of [w.owner, w.ceo, w.staffer, w.outsider]) {
      const tex = await asUser(w.t, user).query(api.functions.nodesListing.listFolder, { workspaceId: w.ws, path: "tex" });
      expect((tex?.entries ?? []).map((entry) => entry.name)).toEqual([]);
      const groups = await asUser(w.t, user).query(api.functions.nodesListing.listFolder, { workspaceId: w.ws, path: "tex/groups" });
      expect((groups?.entries ?? []).map((entry) => entry.name)).toEqual([]);
    }
  });

  test("cannot be written over, nor change who may see them", async () => {
    const w = await world();
    const owner = await clearance(w, w.owner);
    const refused = await captureError(() => op(w, owner.scope, owner.grantedNames, { kind: "write", path: CEO_MEMORY, text: "# mine\n" }));
    expect(errorCode(refused)).toBe("FILE_NOT_FOUND");
    for (const path of ["tex/groups", CEO_MEMORY]) {
      const answer = await w.t.run(async (ctx) =>
        await setAccessRow(ctx as unknown as MutationCtx, { workspaceId: w.ws, path, base: "team", grantees: [], actor: { userId: w.owner, role: "owner" } }),
      );
      expect(answer, path).toEqual({ ok: false, code: "FORBIDDEN" });
    }
  });

  test("nor its line in the audit trail, which names a chat's person to the workspace", async () => {
    const w = await world();
    await w.t.run(async (ctx) => {
      await recordAudit(ctx as unknown as MutationCtx, { workspaceId: w.ws, actorUserId: w.ceo, actorClientId: "context_texts_group", action: "file.write", paths: [CEO_MEMORY] });
      await recordAudit(ctx as unknown as MutationCtx, { workspaceId: w.ws, actorUserId: w.outsider, action: "file.write", paths: [GUIDE] });
    });
    const trail = await asUser(w.t, w.owner).query(api.functions.audit.listEvents, { workspaceId: w.ws, limit: 100 });
    expect(trail.some((row) => row.paths.includes(GUIDE))).toBe(true);
    expect(trail.some((row) => row.actorUserId === w.ceo)).toBe(false);
  });
});
