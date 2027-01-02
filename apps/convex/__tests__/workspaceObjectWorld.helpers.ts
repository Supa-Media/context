/**
 * A control plane wired to real workspace objects (`apps/mcp/src/workspaceStore/serve.js` on node:sqlite) through the
 * gateway's real door.
 */

import { createRequire } from "node:module";
import { expect, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { handleWorkspaceStoreDoor } from "../../mcp/src/workspaceStore/door.js";
import { serveWorkspaceStore } from "../../mcp/src/workspaceStore/serve.js";
import { workspaceAccess } from "../../mcp/src/workspaceStore/accessRows.js";
import { workspaceMembers } from "../../mcp/src/workspaceStore/members.js";
import { mirrorOutbox } from "../../mcp/src/workspaceStore/mirrorOutbox.js";
import { workspaceLooks } from "../../mcp/src/workspaceStore/looksRows.js";
import { workspaceFacts } from "../../mcp/src/workspaceStore/facts.js";
import { workspaceShareLinks } from "../../mcp/src/workspaceStore/shareLinks.js";
import { workspaceRows } from "../../mcp/src/workspaceStore/rows.js";
import { phoneIndexClient } from "../../mcp/src/workspaceStore/phoneIndex.js";
import { personRows } from "../../mcp/src/workspaceStore/personRows.js";
import { texObjects } from "../../mcp/src/texStore/objects.js";
import { TEST_GATEWAY_SECRET, createUser, createWorkspace, gatewayPost, setupTest, type TestConvex } from "./fixtures.helpers";
import { fillObject } from "./standIn/fillObject.helpers";
import { openTexStoreTicket } from "./objectTicket.helpers";

export { fillObject };

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const GATEWAY = "https://gateway.example.invalid";

export function durableSql() {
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
    transact<T>(work: () => T): T {
      db.exec("BEGIN");
      try {
        const result = work();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

type ObjectStore = {
  shareLinks: ReturnType<typeof workspaceShareLinks>;
  shareKey: string;
  indexShare: (hash: string, workspaceId: string) => Promise<unknown>;
  takeShareLinks: (workspaceId: string) => Promise<unknown[]>;
  log: () => void;
  rows: ReturnType<typeof workspaceRows>;
  objects: ReturnType<typeof texObjects>;
  looks: ReturnType<typeof workspaceLooks>;
  person: ReturnType<typeof personRows>;
  phoneIndex: ReturnType<typeof phoneIndexClient>;
  sql: ReturnType<typeof durableSql>;
  transact: <T>(work: () => T) => T;
};

export function opOf(init: RequestInit): string {
  const headers = new Headers(init.headers);
  try {
    return (JSON.parse(decodeURIComponent(headers.get("x-tex-call") ?? "null")) as { op?: string } | null)?.op ?? "";
  } catch {
    return "";
  }
}

export async function world() {
  const t = setupTest();
  const owner = await createUser(t, "object-push@example.com");
  const workspaceId = await createWorkspace(t, owner, "object-push", { kind: "shared" });
  const stores = new Map<string, ObjectStore>();
  const env = {
    GATEWAY_SECRET: TEST_GATEWAY_SECRET,
    WORKSPACE_STORE: {
      idFromName: (name: string) => name,
      get: (name: string) => {
        if (!stores.has(name)) {
          const sql = durableSql();
          const rows = workspaceRows(sql);
          stores.set(name, {
            shareLinks: workspaceShareLinks(sql),
            shareKey: TEST_GATEWAY_SECRET,
            indexShare: async () => undefined,
            // Asked as the gateway asks, over the control plane's own route.
            takeShareLinks: async (id: string) => ((await (await gatewayPost(t, "/gateway/links/list", { workspaceId: id })).json()) as { links: unknown[] }).links,
            log: () => {},
            rows,
            objects: texObjects(sql),
            looks: workspaceLooks(sql), person: personRows(sql), phoneIndex: phoneIndexClient(env), sql, transact: (work) => sql.transact(work) });
        }
        const held = stores.get(name)!;
        return { fetch: (request: Request) => serveWorkspaceStore(held, request) };
      },
    },
  };
  const controlPlane = { openTexStoreTicket };
  let calls = 0;
  let held = false;
  const seen: string[] = [];
  const failing = new Set<string>();
  let beforeCall: (op: string) => Promise<void> = async () => {};
  vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
  vi.stubEnv("GATEWAY_SECRET", TEST_GATEWAY_SECRET);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls += 1;
    if (held) throw new Error("the object is not reachable yet");
    const op = opOf(init);
    seen.push(op);
    if (failing.has(op)) throw new Error(`the object refused ${op}`);
    await beforeCall(op);
    if (!String(url).startsWith(`${GATEWAY}/internal/workspace-store`)) throw new Error(`unexpected fetch ${url}`);
    return await handleWorkspaceStoreDoor(new Request(url, init), env, { controlPlane });
  });
  /** Ask the workspace's object as the gateway would. */
  const lookup = async (path: string, scope: "private" | "team") => {
    const held = stores.get(`workspace:${workspaceId}`);
    if (held === undefined) return null;
    const response = await serveWorkspaceStore(
      held,
      new Request("https://workspace-store.internal/ask", {
        method: "POST",
        headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.rows.lookup" })) },
        body: JSON.stringify({ workspaceId, paths: [path], scope, groups: [], audience: "member" }),
      }),
    );
    const answer = (await response.json()) as { rows: { found: boolean; path?: string }[]; behind?: boolean };
    return { ...answer.rows[0], ...(answer.behind === true ? { behind: true } : {}) };
  };
  return {
    t,
    owner,
    workspaceId,
    lookup,
    stores,
    /** The gateway's own way in to any object, for what the control plane may not ask. */
    env,
    calls: () => calls,
    hold: (on: boolean) => (held = on),
    /** Every object op asked, in order. */
    ops: () => [...seen],
    /** Refuse these ops at the object's door. */
    fail: (ops: string[]) => {
      failing.clear();
      for (const op of ops) failing.add(op);
    },
    /** Run before each object op reaches the object: to look at the control plane as the op leaves. */
    onCall: (hook: (op: string) => Promise<void>) => (beforeCall = hook),
  };
}

/**
 * The whole object of a workspace made in this world, as `workspaceStore.js` builds it: the world's own keep no members,
 * access or facts.
 */
export function wholeObject({ stores, env }: Pick<Awaited<ReturnType<typeof world>>, "stores" | "env">, workspaceId: Id<"workspaces">): void {
  const sql = durableSql();
  const objects = texObjects(sql);
  const shareLinks = workspaceShareLinks(sql);
  shareLinks.markCarried(1);
  stores.set(`workspace:${workspaceId}`, {
    shareLinks,
    rows: workspaceRows(sql),
    objects,
    looks: workspaceLooks(sql),
    person: personRows(sql),
    phoneIndex: phoneIndexClient(env),
    sql,
    transact: (work: () => never) => sql.transact(work),
    access: workspaceAccess(sql),
    members: workspaceMembers(sql),
    facts: workspaceFacts(sql, objects),
    mirror: mirrorOutbox(sql),
    mirrorSoon: () => {},
    now: () => Date.now(),
  } as never);
}

export async function setHome(t: TestConvex, workspaceId: Id<"workspaces">, home: "bucket" | "dual" | "object") {
  await t.run(async (ctx) => {
    const held = await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
    if (held === null) await ctx.db.insert("workspaceObjectHomes", { workspaceId, home, since: Date.now() });
    else await ctx.db.patch(held._id, { home });
  });
}

/** Move a workspace onto its object as the real move does: the whole tree and access pushed, then both sides at home `object`. */
export async function moveOnto(w: Pick<Awaited<ReturnType<typeof world>>, "t" | "workspaceId" | "stores">) {
  await setHome(w.t, w.workspaceId, "object");
  await fillObject(w.t, w.workspaceId);
  atHome(w);
}

/** The workspace's object says its notes live in it, and keeps their facts, as a real one does from then on. */
export function atHome({ stores, workspaceId }: Pick<Awaited<ReturnType<typeof world>>, "workspaceId" | "stores">) {
  const held = stores.get(`workspace:${workspaceId}`)!;
  held.rows.setHome("object");
  // Every production workspace's object holds all its notes before it is home to them (`workspaceObjectsMove.ts`).
  (held.rows as unknown as { markBackfilled: (at: number) => void }).markBackfilled(1);
  const kept = held as { facts?: unknown };
  kept.facts ??= workspaceFacts(held.sql, held.objects);
}

export async function setFolder(t: TestConvex, workspaceId: Id<"workspaces">, owner: Id<"users">, path: string, base: "private" | "team") {
  const answer = await t.mutation(internal.functions.testAccess.setAccess, {
    workspaceId,
    path,
    base,
    kind: "folder",
    actor: { userId: owner, role: "owner" },
  });
  expect(answer).toMatchObject({ ok: true });
}

export const noteIdAt = (t: TestConvex, workspaceId: Id<"workspaces">, path: string) =>
  t.run(async (ctx) => {
    const rows = await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId).eq("path", path)).collect();
    return rows.find((row) => row.goneAt === undefined)?.noteId ?? null;
  });

