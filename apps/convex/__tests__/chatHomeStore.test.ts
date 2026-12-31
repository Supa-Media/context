/**
 * A CHAT'S HOME IN THE PINNED WORKSPACE: ITS NOTES ARE KEPT IN THE CHAT'S OWN OBJECT, AND OPEN TO ITS PEOPLE ALONE
 * (`lib/textGroupHome.ts`, `docs/decisions/texting-assistant/chat-homes.md`).
 *
 * Every value is fake. The Durable Object is the real object behind the real door; its ticket is the real one.
 *
 * Sabotage: `chatHomePaths` naming no path for a read: "the people named on the home" fails (STORAGE_FAILED, the store
 * refuses the chat's key). Dropping its `write` arm: the same test fails at the first save, while the refusals stand.
 */

import { createRequire } from "node:module";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { handleTexStoreDoor } from "../../mcp/src/texStore/door.js";
import { texObjects } from "../../mcp/src/texStore/objects.js";
import { serveTexStore } from "../../mcp/src/texStore/wire.js";
import { visibleGrantedPaths } from "../functions/lib/grants/outsider";
import { ensureChatHome } from "../functions/lib/textGroupHome";
import { PRIVACY_KEY } from "../functions/lib/privacy";
import { asUser, addMember, copyTree, createUser, createWorkspace, drainScheduled, gatewayPost, seedStorageBinding, TEST_GATEWAY_SECRET } from "./fixtures.helpers";
import { liveFileAt, liveFilesUnder } from "./contextMove.helpers";
import { migrate, pinnedWorld, visibleTo, clearanceOf, type PinnedWorld } from "./pinnedReaders.helpers";
import { renderPrivacyManifestForFolders } from "./seededRules.helpers";
import { memoryS3 } from "./storeStub.helpers";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");

vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const GATEWAY = "https://gateway.example.invalid";
const KEY_A = "a".repeat(64);
const MARKER = "zzchathomemarker";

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
  acme: Id<"workspaces">;
  objects: Map<string, ReturnType<typeof texObjects>>;
  chat: Id<"textGroups">;
  home: string;
};

/** The pinned world with one chat's home naming Ada and Mel, a shared workspace of Ada's, and the real Tex store door. */
async function world(): Promise<World> {
  const w = await pinnedWorld();
  await migrate(w);
  const ada = await createUser(w.t, "ada@example.invalid");
  const acme = await createWorkspace(w.t, ada, "acme", { kind: "shared" });
  const source = memoryS3("acme-bucket", { ignoreConditionalDelete: true });
  source.seed(PRIVACY_KEY, renderPrivacyManifestForFolders(["1-projects"], "shared"));
  source.seed("1-projects/plan.md", "# Plan\n");
  const capabilities = { conditionalWrite: true, conditionalCreate: true, conditionalDelete: false };
  await w.t.run(async (ctx) => {
    const binding = await ctx.db.query("storageBindings").withIndex("by_workspace", (q) => q.eq("workspaceId", w.pinned)).unique();
    await ctx.db.patch(binding!._id, { capabilities });
  });
  await seedStorageBinding(w.t, { workspaceId: acme, boundBy: ada, bucket: "acme-bucket", capabilities });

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
  const buckets = [w.backend, source];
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
  await drainScheduled(w.t);
  // The console reaches Tex's objects only once the workspaces are laid (the copy passes would otherwise use the door).
  vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
  vi.stubEnv("GATEWAY_SECRET", TEST_GATEWAY_SECRET);

  const { chat, home } = await w.t.run(async (ctx) => {
    const chat = await ctx.db.insert("textGroups", { groupKey: KEY_A, workspaceId: acme, boundBy: ada, lastSeenAt: 1 });
    const home = await ensureChatHome(ctx as unknown as MutationCtx, (await ctx.db.get(chat))!, [ada, w.mel], ada);
    return { chat, home: home! };
  });
  return { ...w, ada, acme, objects, chat, home };
}

type Asked = { kind: "read"; path: string } | { kind: "write"; path: string; text: string };
/** One operation as `userId`, at their own clearance: the note's text, the answer's kind, or the refusal's code. */
async function as(w: World, userId: Id<"users">, operation: Asked): Promise<string> {
  const { scope, grantedNames } = await clearanceOf(w, userId);
  return await w.t
    .action(internal.functions.files.runFileOperation, { workspaceId: w.pinned, scope, ...(grantedNames === undefined ? {} : { grantedNames }), operation })
    .then((result) => (result.kind === "file" ? result.text : result.kind), (error: { data?: { code?: string } }) => error?.data?.code ?? "threw");
}

describe("a chat's home", () => {
  test("the people named on the home save and open its notes in the chat's object, and nobody else can", async () => {
    const w = await world();
    const path = `${w.home}/flights.md`;
    expect(await as(w, w.mel, { kind: "write", path, text: `# Flights\n\n${MARKER}\n` })).toBe("written");

    // Kept in the chat's object under its key, and in no bucket.
    const row = await liveFileAt(w.t, w.pinned, path);
    expect(row!.storageKey).toMatch(new RegExp(`^tex/chat:${KEY_A}/`));
    expect(w.objects.get(`chat:${KEY_A}`)!.list({}).objects).toHaveLength(1);
    expect(JSON.stringify([...w.backend.objects.keys()])).not.toContain("tex/groups");
    // Its row is sealed to people, never opened to the pin's team.
    const grants = await w.t.run((ctx) => ctx.db.query("nodeAccess").withIndex("by_node", (q) => q.eq("nodeId", row!._id)).collect());
    expect(grants.filter((grant) => grant.granteeKind !== "user")).toEqual([]);

    expect(await as(w, w.mel, { kind: "read", path })).toContain(MARKER);
    expect(await w.t.run((ctx) => visibleGrantedPaths(ctx, { userId: w.ada, workspaceId: w.pinned, paths: [path] }))).toEqual([path]);
    // Another member of the pin and its owner: not its text, not its name, not a save over it or beside it.
    for (const userId of [w.tess, w.staff]) {
      expect(await as(w, userId, { kind: "read", path }), String(userId)).toBe("FILE_NOT_FOUND");
      expect(await as(w, userId, { kind: "write", path, text: "planted" }), String(userId)).toBe("FILE_NOT_FOUND");
      expect(await as(w, userId, { kind: "write", path: `${w.home}/planted.md`, text: "planted" }), String(userId)).toBe("FILE_NOT_FOUND");
      const { scope, grantedNames } = await clearanceOf(w, userId);
      expect(await visibleTo(w, scope, grantedNames), String(userId)).not.toContain(path);
    }
  });

  test("a person's own move cannot carry a folder into a home, whatever their roles", async () => {
    const w = await world();
    await addMember(w.t, w.pinned, w.ada, "editor", w.staff);
    const { moveId } = await asUser(w.t, w.ada).action(api.functions.contextMoves.startContextMove, {
      sourceWorkspaceId: w.acme, from: "1-projects", destinationWorkspaceId: w.pinned, to: w.home,
    });
    await drainScheduled(w.t);
    expect((await w.t.run((ctx) => ctx.db.get(moveId)))?.status).toBe("failed");
    expect(await liveFilesUnder(w.t, w.pinned, `${w.home}/`)).toEqual([]);
    expect(await liveFileAt(w.t, w.acme, "1-projects/plan.md")).not.toBeNull();
  });

  /** Sabotage: drop either `chatHome` check in `contextMoves.ts`. */
  test("a chat's old move is never run or resumed on a person's roles", async () => {
    const w = await world();
    await addMember(w.t, w.pinned, w.ada, "editor", w.staff);
    const moveId = await w.t.run((ctx) =>
      ctx.db.insert("contextMoves", {
        sourceWorkspaceId: w.acme, destinationWorkspaceId: w.pinned, actorUserId: w.ada, from: "1-projects", to: "1-projects-in",
        status: "moving", movedObjects: 0, movedBytes: 0, skipped: [], chatHome: { groupId: w.chat }, createdAt: 1, updatedAt: 1,
      }),
    );
    await w.t.action(internal.functions.contextMoves.advanceContextMove, { moveId, passesLeft: 10 });
    await drainScheduled(w.t);
    expect(await w.t.run((ctx) => ctx.db.get(moveId))).toMatchObject({ status: "failed", movedObjects: 0 });
    await expect(asUser(w.t, w.ada).action(api.functions.contextMoves.resumeContextMove, { moveId })).rejects.toThrow();
    expect((await w.t.run((ctx) => ctx.db.get(moveId)))?.status).toBe("failed");
    expect(await liveFileAt(w.t, w.acme, "1-projects/plan.md")).not.toBeNull();
  });
});
