/**
 * The control plane and a workspace's real object (`apps/mcp/src/workspaceStore.js`, over `node:sqlite`), joined as
 * production joins them, for the tests of links that follow a move (SUPA-378): a move is the object's own, its mirror
 * goes through the gateway's route, what that queues runs through the real queue (`functions/linkRepairs.ts`), and the
 * repair reaches the object through the real door.
 *
 * The object imports most of the gateway, so its file is read by a glob: the tests that use this helper then count as ones
 * that read the whole gateway (`scripts/convex-gateway-reads.mjs`) and run in Gateway Contracts on every gateway change,
 * and the rest of this suite doesn't have to.
 */

import { vi } from "vitest";
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { linkTargetOf, parseLinks } from "../../../mcp/src/links.js";
import { workspaceClient } from "../../../mcp/src/workspaceStore/api.js";
import { flushMirror } from "../../../mcp/src/workspaceStore/mirrorFlush.js";
import { handleWorkspaceStoreDoor } from "../../../mcp/src/workspaceStore/door.js";
import { FAKE_STORAGE, TEST_GATEWAY_SECRET, copyTree, createUser, createWorkspace, gatewayPost, seedStorageBinding, setupTest } from "../fixtures.helpers";
import { durableSqlite } from "../../../mcp/test/durableSqlite.mjs";
import { memoryS3 } from "../storeStub.helpers";
import { setFolder } from "../workspaceObjectWorld.helpers";

const OBJECT = import.meta.glob("../../../mcp/src/workspaceStore*.js", { eager: true, import: "WorkspaceStore" });
const WorkspaceStore = Object.values(OBJECT)[0];
const GATEWAY = "https://gateway.example.invalid";
type Json = Record<string, any>;

export async function movedWorld(notes: Record<string, string>, { flag = "on", access = {} }: { flag?: string; access?: Record<string, "team" | "private"> } = {}) {
  const t = setupTest();
  const owner = await createUser(t, "moved-links@example.com");
  const workspaceId = await createWorkspace(t, owner, "moved-links", { kind: "shared" });
  const backend = memoryS3(FAKE_STORAGE.bucket);
  for (const [path, text] of Object.entries(notes)) backend.seed(path, text);

  const { sql, transact } = durableSqlite() as Json;
  const state = {
    id: { toString: () => `workspace:${workspaceId}` },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise: Promise<unknown>) => void promise.catch(() => {}),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  let object: Json;
  const env: Json = {
    GATEWAY_SECRET: TEST_GATEWAY_SECRET,
    WORKSPACE_STORE: { idFromName: (name: string) => name, get: () => ({ fetch: (request: Request) => object.fetch(request) }) },
  };
  const start = (value: string): Json => {
    object = new (WorkspaceStore as any)(state, { ...env, CONTEXT_MOVE_LOG: value });
    return object.ready();
  };
  const controlPlane = {
    openTexStoreTicket: async (ticket: string) => ((await (await gatewayPost(t, "/gateway/tex-store/open", { ticket })).json()) as Json).opened,
  };
  const failing = new Set<string>();
  const answers = new Map<string, () => Response>();
  const asked: string[] = [];
  let before: (op: string) => Promise<void> = async () => {};
  // The notes are laid out over the bucket alone, before there is a gateway to ask.
  vi.stubGlobal("fetch", backend.fetchImpl);
  await seedStorageBinding(t, { workspaceId, boundBy: owner, status: "connected" });
  await copyTree(t, workspaceId);
  vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
  vi.stubEnv("GATEWAY_SECRET", TEST_GATEWAY_SECRET);
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (!url.startsWith(GATEWAY)) return await backend.fetchImpl(input, init);
    const op = (JSON.parse(decodeURIComponent(new Headers(init.headers).get("x-tex-call") ?? "null")) as Json | null)?.op ?? "";
    asked.push(op);
    if (failing.has(op)) throw new Error("the object is not reachable");
    const said = answers.get(op);
    if (said !== undefined) return said();
    await before(op);
    return await handleWorkspaceStoreDoor(new Request(url, init), env as never, { controlPlane } as never);
  });

  let raw = start("off");
  raw.rows.pinWorkspace(workspaceId);
  const rows = () => t.run(async (ctx) => (await ctx.db.query("nodes").collect()).filter((row) => row.workspaceId === workspaceId));
  // One repair at a time, when a test asks for it: what a move schedules is left where it is.
  const push = async () => {
    await t.run(async (ctx) => {
      await ctx.db.insert("workspaceObjectOutbox", { workspaceId, nodeIds: [], all: true, access: true, at: Date.now() });
    });
    await t.action(internal.functions.workspaceObjectPush.drain, { workspaceId });
  };
  await t.run(async (ctx) => {
    await ctx.db.insert("workspaceObjectHomes", { workspaceId, home: "object", since: 1, backfilledAt: 1 });
  });
  for (const [path, base] of Object.entries({ projects: "team", ...access })) await setFolder(t, workspaceId, owner, path, base as "team");
  await push();
  for (const row of await rows()) {
    if (row.storageKey === undefined) continue;
    await raw.objects.put(row.storageKey, backend.objects.get(row.storageKey)?.body ?? "");
  }
  raw.rows.setHome("object");
  raw.rows.markBackfilled(1);
  raw.forwarding?.put?.({ version: 1, entries: [] });
  raw = start(flag);

  const client = workspaceClient(env as never, workspaceId) as Json;
  const rowAt = (path: string): Json | null => raw.rows.byPath(path);
  const textOf = (path: string): string => new TextDecoder().decode(raw.objects.get(rowAt(path)!.storageKey ?? `notes/${rowAt(path)!.noteId}.md`, {}).body);
  const who = { scope: "private", groups: [], userId: null };

  const w = {
    t, owner, workspaceId, client, backend, textOf, asked,
    get raw() { return raw; },
    fail: (...ops: string[]) => void (failing.clear(), ops.forEach((op) => failing.add(op))),
    /** Answer one call as a gateway of another version would. */
    answer: (op: string, respond: () => Response) => void answers.set(op, respond),
    onCall: (hook: (op: string) => Promise<void>) => void (before = hook),
    idAt: (path: string): string | null => rowAt(path)?.noteId ?? null,
    /** The object's queued changes, taken by the control plane through its own route. */
    async mirror() {
      const { done } = await flushMirror(raw as never, async (id: string, changes: unknown[]) => await (await gatewayPost(t, "/gateway/rows/mirror", { workspaceId: id, changes })).json());
      if (!done) throw new Error("the mirror did not take a change");
    },
    async move(from: string, to: string, { mirrored = true } = {}) {
      const answer = await client.write.move({ from, to, ...who });
      if (answer.ok !== true) throw new Error(JSON.stringify(answer));
      if (mirrored) await w.mirror();
    },
    async save(path: string, text: string) {
      const { collaboration } = await client.collab.read({ path, byPath: true, start: true });
      const { noteId, storageKey } = rowAt(path)!;
      const answer = await client.collab.replace({ path, key: storageKey ?? `notes/${noteId}.md`, noteId, expectedEtag: collaboration.etag, text });
      if (answer.result?.text !== text) throw new Error(JSON.stringify(answer).slice(0, 300));
      await w.mirror();
    },
    /** One entry's worth of the real queue, and whatever it hands on. */
    repair: () => t.action(internal.functions.linkRepairs.repairWorkspace, { workspaceId }),
    queue: () => t.run(async (ctx) => await ctx.db.query("linkRepairs").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId as Id<"workspaces">)).collect()),
    /** The id of the note each path link in the note at `path` opens now, in order; `null` for none. */
    opens: (path: string) =>
      parseLinks(textOf(path)).map((link: Json) => {
        const target = linkTargetOf(link as never, path) as Json | null;
        return target?.kind === "path" ? w.idAt(target.path) : null;
      }),
    async trash(path: string): Promise<string> {
      const answer = await client.write.trash({ path, ...who });
      if (answer.ok !== true) throw new Error(JSON.stringify(answer));
      await w.mirror();
      return answer.to;
    },
    async restore(from: string, to: string) {
      const answer = await client.write.restore({ from, to, ...who });
      if (answer.ok !== true) throw new Error(JSON.stringify(answer));
      await w.mirror();
    },
    pathOf: (id: string): string | null => raw.rows.byNoteId(id)?.path ?? null,
    /** The links left alone in the note at `path`. */
    marks: (path: string): string[] =>
      raw.sql.exec("SELECT link FROM ws_link_state WHERE key = ? AND mark = 1", `notes/${rowAt(path)!.noteId}.md`).toArray().map((row: Json) => row.link.slice(1)),
    stats: () => raw.moveLinks.sweep.stats() as Json,
    push,
    restart: (value: string) => void (raw = start(value)),
  };
  return w;
}
