/**
 * A GROUP CHAT'S OLD NOTES MOVE INTO ITS HOME, AND NOTHING ELSE MOVES (Sayo and Patrick, 2026-11-30, item 5;
 * `functions/chatNotesMove.ts`, `lib/chatOldNotes.ts`).
 *
 * `tex/groups` is sealed in every workspace, so the memory and voice notes a chat kept under it in the workspace it
 * was bound to open to nobody. Each one whose chat has a home moves there, by the ordinary cross-context move marked as
 * the chat's own old note. What must hold:
 *
 *  - a dry run writes nothing, and counts what a real run would move, leave or refuse;
 *  - a real run moves the CEO chat's memory and voice into its home, readable by its people; the staff chat, with no
 *    home, is refused; a note no chat's key names, and the shared playbook, stay sealed where they are, undeleted;
 *  - the marker moves one chat's own old note into that chat's home and nothing else: not another chat's note, not
 *    another name in the home, not from the pin.
 *
 * Every value is fake.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named test observed failing, reverted.
 *
 *  1. `ownOldNote` taking any `chat-<hex>.md` (no hash check) -> "not another chat's note" fails.
 *  2. `oldNoteMoveAccess` without the `to` check -> "not another name in the home" fails.
 *  3. `openOldNoteMove` not naming the mover on the note's row -> "a real run moves" fails (the sealed source reads
 *     as missing).
 *  4. `chatHomesMoveRefused` without the old note's way into the trash (`lib/nodes/sealedChats.ts`) -> "a real run
 *     moves" fails (the source delete is refused, and the move takes its copy back with CONFLICT_STOPPED).
 */

import { createRequire } from "node:module";
import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { handleTexStoreDoor } from "../../mcp/src/texStore/door.js";
import { texObjects } from "../../mcp/src/texStore/objects.js";
import { serveTexStore } from "../../mcp/src/texStore/wire.js";
import { visibleGrantedPaths } from "../functions/lib/grants/outsider";
import { ensureChatHome } from "../functions/lib/textGroupHome";
import { PRIVACY_KEY } from "../functions/lib/privacy";
import { addMember, copyTree, createUser, createWorkspace, drainScheduled, gatewayPost, seedStorageBinding, TEST_GATEWAY_SECRET } from "./fixtures.helpers";
import { liveFileAt, liveFilesUnder } from "./contextMove.helpers";
import { migrate, pinnedWorld, type PinnedWorld } from "./pinnedReaders.helpers";
import { renderPrivacyManifestForFolders } from "./seededRules.helpers";
import { memoryS3, type MemoryS3 } from "./storeStub.helpers";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");

vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const GATEWAY = "https://gateway.example.invalid";
const KEY_A = "a".repeat(64);
const KEY_B = "b".repeat(64);
const WORDS_A = "chair-blast-tiger";
const WORDS_B = "lamp-river-stone";
const FOLDER_A = `tex/chats/${WORDS_A}`;
const FOLDER_B = `tex/chats/${WORDS_B}`;
const MARKER = "zzretiremarker";

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query: string, ...binds: unknown[]) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const all = statement.all(...(binds as never[]));
        return { toArray: () => all };
      }
      statement.run(...(binds as never[]));
      return { toArray: () => [] };
    },
  };
}

type World = PinnedWorld & {
  ada: Id<"users">;
  bo: Id<"users">;
  acme: Id<"workspaces">;
  other: Id<"workspaces">;
  source: MemoryS3;
  objects: Map<string, ReturnType<typeof texObjects>>;
};

/**
 * The pinned world, a shared workspace `acme` holding two guest chats' folders and a neighbour note, a second shared
 * workspace, and the gateway's Tex door in front of real Durable Object storage.
 */
async function world(seedMore: (source: MemoryS3) => Promise<void>): Promise<World> {
  const w = await pinnedWorld();
  await migrate(w);
  const ada = await createUser(w.t, "ada@example.invalid");
  const bo = await createUser(w.t, "bo@example.invalid");
  const acme = await createWorkspace(w.t, ada, "acme", { kind: "shared" });
  await addMember(w.t, acme, bo, "editor", ada);
  const other = await createWorkspace(w.t, ada, "elsewhere", { kind: "shared" });

  const source = memoryS3("acme-bucket", { ignoreConditionalDelete: true });
  source.seed(PRIVACY_KEY, renderPrivacyManifestForFolders(["1-projects", "tex"], "shared"));
  source.seed(`${FOLDER_A}/flights.md`, `# Flights\n\n${MARKER}\n`);
  source.seed(`${FOLDER_A}/hotels.md`, `# Hotels, written by a member\n\n${MARKER}\n`);
  source.seed(`${FOLDER_A}/sub/notes.md`, `# Deeper\n\n${MARKER}\n`);
  source.seed(`${FOLDER_B}/other-chat.md`, `# Another chat\n\n${MARKER}\n`);
  source.seed("1-projects/neighbour.md", `# Neighbour\n\n${MARKER}\n`);
  const otherBucket = memoryS3("elsewhere-bucket", { ignoreConditionalDelete: true });
  otherBucket.seed(PRIVACY_KEY, renderPrivacyManifestForFolders(["1-projects"], "shared"));
  otherBucket.seed("1-projects/hello.md", "# Hello\n");
  // A folder at the very path a guest chat's is, in a workspace that is not the chat's.
  otherBucket.seed(`${FOLDER_A}/decoy.md`, "# Decoy\n");
  await seedMore(source);
  const capabilities = { conditionalWrite: true, conditionalCreate: true, conditionalDelete: false };
  await w.t.run(async (ctx) => {
    const binding = await ctx.db.query("storageBindings").withIndex("by_workspace", (q) => q.eq("workspaceId", w.pinned)).unique();
    await ctx.db.patch(binding!._id, { capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: false } });
  });
  await seedStorageBinding(w.t, { workspaceId: acme, boundBy: ada, bucket: "acme-bucket", capabilities });
  await seedStorageBinding(w.t, { workspaceId: other, boundBy: ada, bucket: "elsewhere-bucket", capabilities });

  const objects = new Map<string, ReturnType<typeof texObjects>>();
  const env = {
    GATEWAY_SECRET: TEST_GATEWAY_SECRET,
    TEX_STORE: {
      idFromName: (name: string) => name,
      // The gateway reaches each owner's store placed in eastern North America, `enam:<owner>` (`texStore/move.js`); kept here by owner.
      get: (placed: string) => {
        const name = placed.replace(/^enam:/, "");
        if (!objects.has(name)) objects.set(name, texObjects(durableSql()));
        const held = objects.get(name)!;
        return { fetch: (request: Request) => serveTexStore(held, request) };
      },
    },
  };
  const controlPlane = {
    async openTexStoreTicket(ticket: string) {
      const response = await gatewayPost(w.t, "/gateway/tex-store/open", { ticket });
      const { opened } = (await response.json()) as { opened: { workspaceId: string; owners: string[] } | null };
      return opened;
    },
  };
  const buckets = [w.backend, source, otherBucket];
  vi.stubGlobal("fetch", async (input: URL | RequestInfo, init: RequestInit = {}): Promise<Response> => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith(GATEWAY)) return await handleTexStoreDoor(new Request(url, init), env, { controlPlane });
    let last: Response | null = null;
    for (const bucket of buckets) {
      const answer = await bucket.fetchImpl(input, init);
      if (answer.status !== 404 || !(await answer.clone().text()).includes("NoSuchBucket")) return answer;
      last = answer;
    }
    return last!;
  });
  await copyTree(w.t, acme);
  await copyTree(w.t, other);
  await drainScheduled(w.t);
  // The console reaches Tex's objects only once the workspaces are laid (the copy passes would otherwise use the door).
  vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
  vi.stubEnv("GATEWAY_SECRET", TEST_GATEWAY_SECRET);

  return { ...w, ada, bo, acme, other, source, objects };
}

async function hash12(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 12);
}

type Chats = { ceoChat: Id<"textGroups">; staffChat: Id<"textGroups">; ceoMemory: string; ceoVoice: string; staffMemory: string };

/** The CEO chat (with a home naming Ada) and the staff chat (no home), each with old notes in `acme`. */
async function chats(w: World): Promise<Chats> {
  const ceo = await w.t.run(async (ctx) => await ctx.db.insert("textGroups", { groupKey: KEY_A, workspaceId: w.acme, boundBy: w.ada, sponsorId: w.ada, homeUsers: [w.ada], lastSeenAt: 1 }));
  const staff = await w.t.run(async (ctx) => await ctx.db.insert("textGroups", { groupKey: KEY_B, workspaceId: w.acme, boundBy: w.ada, homeUsers: [w.bo], lastSeenAt: 1 }));
  const folder = await w.t.run(async (ctx) => await ensureChatHome(ctx as unknown as MutationCtx, (await ctx.db.get(ceo))!, [w.ada], w.ada));
  if (folder === null) throw new Error("no home was made");
  return { ceoChat: ceo, staffChat: staff, ceoMemory: `tex/groups/chat-${await hash12(KEY_A)}.md`, ceoVoice: `tex/groups/voice-${await hash12(KEY_A)}.md`, staffMemory: `tex/groups/chat-${await hash12(KEY_B)}.md` };
}

async function seededWorld(): Promise<World & Chats> {
  const w = await world(async (source) => {
    source.seed(`tex/groups/chat-${await hash12(KEY_A)}.md`, `# Tex's memory of this group chat\n\n${MARKER}\n`);
    source.seed(`tex/groups/voice-${await hash12(KEY_A)}.md`, `- short ${MARKER}\n`);
    source.seed(`tex/groups/chat-${await hash12(KEY_B)}.md`, `# Tex's memory of this group chat\n\n${MARKER}\n`);
    source.seed("tex/groups/chat-0123456789ab.md", `# nobody's\n\n${MARKER}\n`);
    source.seed("tex/groups/playbook.md", `# Playbook\n\n${MARKER}\n`);
  });
  return { ...w, ...(await chats(w)) };
}

const run = (w: World, dryRun: boolean) => w.t.action(internal.functions.chatNotesMove.run, { dryRun });
const movesOf = (w: World) => w.t.run((ctx) => ctx.db.query("contextMoves").collect());
const homeOf = async (w: World, chat: Id<"textGroups">) => `tex/groups/${(await w.t.run((ctx) => ctx.db.get(chat)))!.homeWords}`;

describe("a dry run", () => {
  test("writes nothing, and counts what a real run would move, leave and refuse", async () => {
    const w = await seededWorld();
    const before = await movesOf(w);
    expect(await run(w, true)).toMatchObject({ notes: 5, wouldMove: 2, started: 0, stays: 2, refused: { NO_HOME: 1 }, finished: true });
    await drainScheduled(w.t);
    expect(await movesOf(w)).toEqual(before);
    expect(await liveFilesUnder(w.t, w.acme, "tex/groups/")).toHaveLength(5);
  });
});

describe("a real run", () => {
  test("moves the chat's memory and voice into its home, and leaves everything else sealed where it is", async () => {
    const w = await seededWorld();
    expect(await run(w, false)).toMatchObject({ started: 2, stays: 2, refused: { NO_HOME: 1 } });
    await drainScheduled(w.t);
    const home = await homeOf(w, w.ceoChat);
    const moved = (await liveFilesUnder(w.t, w.pinned, `${home}/`)).map((row) => row.path.slice(home.length + 1)).sort();
    expect(moved).toEqual(expect.arrayContaining([w.ceoMemory.slice("tex/groups/".length), w.ceoVoice.slice("tex/groups/".length)]));
    const left = (await liveFilesUnder(w.t, w.acme, "tex/groups/")).map((row) => row.path).sort();
    expect(left).toEqual([w.staffMemory, "tex/groups/chat-0123456789ab.md", "tex/groups/playbook.md"].sort());
    // The chat's people read what moved; the staff chat's member does not.
    const paths = [`${home}/${w.ceoMemory.slice("tex/groups/".length)}`];
    expect(await w.t.run(async (ctx) => await visibleGrantedPaths(ctx, { userId: w.ada, workspaceId: w.pinned, paths }))).toEqual(paths);
    expect(await w.t.run(async (ctx) => await visibleGrantedPaths(ctx, { userId: w.bo, workspaceId: w.pinned, paths }))).toEqual([]);
    // Running it again is safe.
    expect(await run(w, false)).toMatchObject({ started: 0 });
  });
});

/** A move row as the marker would make it, with the ends chosen by the test. */
async function markedMove(w: World & Chats, ends: { from: string; to: string; source?: Id<"workspaces"> }) {
  const moveId = await w.t.run(async (ctx) => {
    const now = Date.now();
    return await ctx.db.insert("contextMoves", {
      sourceWorkspaceId: ends.source ?? w.acme,
      destinationWorkspaceId: w.pinned,
      actorUserId: w.ada,
      from: ends.from,
      to: ends.to,
      status: "moving",
      movedObjects: 0,
      movedBytes: 0,
      skipped: [],
      chatHome: { groupId: w.ceoChat, oldNote: true },
      createdAt: now,
      updatedAt: now,
    });
  });
  await w.t.action(internal.functions.contextMoves.advanceContextMove, { moveId, passesLeft: 10 });
  await drainScheduled(w.t);
  return (await w.t.run((ctx) => ctx.db.get(moveId)))!;
}

describe("the marker", () => {
  test("is not another chat's note", async () => {
    const w = await seededWorld();
    const home = await homeOf(w, w.ceoChat);
    const row = await markedMove(w, { from: w.staffMemory, to: `${home}/${w.staffMemory.slice("tex/groups/".length)}` });
    expect(row.status).toBe("failed");
    expect(row.error).toContain("no longer the chat's own folder");
    expect(await liveFileAt(w.t, w.acme, w.staffMemory)).not.toBeNull();
  });

  test("is not another name in the home", async () => {
    const w = await seededWorld();
    const home = await homeOf(w, w.ceoChat);
    const row = await markedMove(w, { from: w.ceoMemory, to: `${home}/elsewhere.md` });
    expect(row.status).toBe("failed");
    expect(row.error).toContain("no longer the chat's own folder");
  });

  test("is not from the pin", async () => {
    const w = await seededWorld();
    const home = await homeOf(w, w.ceoChat);
    const row = await markedMove(w, { from: w.ceoMemory, to: `${home}/${w.ceoMemory.slice("tex/groups/".length)}`, source: w.pinned });
    expect(row.status).toBe("failed");
    expect(row.error).toContain("no longer the chat's own folder");
  });
});
