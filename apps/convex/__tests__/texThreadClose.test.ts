/**
 * Staff closing one conversation thread of a Tex group chat (`functions/texThreadClose.ts`; Billy and Seyi,
 * 2026-12-01): through the gateway's door with a ticket for that chat's object only, reading the threads ledger first,
 * idempotent, one finished entry, audited.
 *
 * Sabotage, each confirmed to fail a case here (2026-12-01): drop the "already finished" check (a finished thread
 * gets a second entry); make the id from the clock (a retried run appends twice); drop the owner check (any text is
 * accepted as an owner).
 */

import { createRequire } from "node:module";
import { afterEach, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import { handleTexStoreDoor } from "../../mcp/src/texStore/door.js";
import { texObjects } from "../../mcp/src/texStore/objects.js";
import { texLedger } from "../../mcp/src/texStore/ledger.js";
import { serveTexStore } from "../../mcp/src/texStore/wire.js";
import { closeProblem, closingEntry } from "../functions/texThreadClose";
import { TEST_GATEWAY_SECRET, createUser, createWorkspace, gatewayPost, setupTest } from "./fixtures.helpers";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const GATEWAY = "https://gateway.example.invalid";
const KEY = "c".repeat(64);
const OTHER = "d".repeat(64);
const AT = 1_700_000_000_000;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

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

async function world() {
  const t = setupTest();
  const ownerId = await createUser(t, "thread-close@example.invalid");
  const workspaceId = await createWorkspace(t, ownerId, "thread-close");
  const objects = new Map<string, ReturnType<typeof texObjects> & { ledger?: ReturnType<typeof texLedger> }>();
  const open = (name: string) => {
    if (!objects.has(name)) {
      const sql = durableSql();
      objects.set(name, Object.assign(texObjects(sql), { ledger: texLedger(sql) }));
    }
    return objects.get(name)!;
  };
  const env = {
    GATEWAY_SECRET: TEST_GATEWAY_SECRET,
    TEX_STORE: { idFromName: (name: string) => name, get: (placed: string) => ({ fetch: (request: Request) => serveTexStore(open(placed.replace(/^enam:/, "")), request) }) },
  };
  const controlPlane = {
    async openTexStoreTicket(ticket: string) {
      const response = await gatewayPost(t, "/gateway/tex-store/open", { ticket });
      return ((await response.json()) as { opened: { workspaceId: string; owners: string[] } | null }).opened;
    },
  };
  vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
  vi.stubEnv("GATEWAY_SECRET", TEST_GATEWAY_SECRET);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => await handleTexStoreDoor(new Request(url, init), env, { controlPlane }));
  await t.run(async (ctx) => {
    await ctx.db.insert("textGroups", { groupKey: KEY, lastSeenAt: 1, workspaceId, homeWords: "kite-willow-rocket" } as never);
    await ctx.db.insert("textGroups", { groupKey: OTHER, lastSeenAt: 1, workspaceId } as never);
  });
  const threads = open(`chat:${KEY}`).ledger!;
  threads.append(`${KEY}.threads`, [
    { v: 1, id: "th1t112", at: AT, kind: "thread", thread: "t112", status: "open", title: "Launch day save bug", texts: ["m1"] },
    { v: 1, id: "th2t112x", at: AT + 10, kind: "thread", thread: "t112", status: "finished" },
    { v: 1, id: "th3t112", at: AT + 20, kind: "thread", thread: "t112", status: "open", texts: ["m2"], reopened: true },
    { v: 1, id: "th4t9", at: AT + 30, kind: "thread", thread: "t9", status: "finished" },
  ]);
  const run = (args: Partial<{ chat: string; thread: string; owner: string; reason: string }> = {}) =>
    t.action(internal.functions.texThreadClose.close, { chat: "kite-willow-rocket", thread: "t112", owner: "@jhon", reason: "Jhon owns the save fix; the group asked Tex to drop it.", ranBy: "dev", approvedBy: "Billy, in mail, 2026-12-01", ...args });
  const entries = (key = KEY) => (open(`chat:${key}`).ledger!.read(`${key}.threads`, {}) as { entries: Record<string, unknown>[] }).entries;
  const audits = () => t.run(async (ctx) => (await ctx.db.query("auditEvents").collect()).filter((event) => event.action === "tex_thread_closed_by_staff"));
  return { t, workspaceId, run, entries, audits };
}

test("a reopened thread gets one finished entry with its owner, and a retried run appends nothing", async () => {
  const w = await world();
  expect(await w.run()).toEqual({ outcome: "closed" });
  const closing = w.entries().filter((entry) => String(entry.id).startsWith("thclose"));
  expect(closing).toEqual([expect.objectContaining({ kind: "thread", thread: "t112", status: "finished", owner: "@jhon", id: `thclose${AT + 20}t112x` })]);
  expect(await w.run()).toEqual({ outcome: "already_finished" });
  expect(w.entries().filter((entry) => String(entry.id).startsWith("thclose"))).toHaveLength(1);
  const audit = await w.audits();
  expect(audit.map((event) => event.details)).toEqual([
    { thread: "t112", outcome: "closed", ranBy: "dev", approvedBy: "Billy, in mail, 2026-12-01" },
    { thread: "t112", outcome: "already_finished", ranBy: "dev", approvedBy: "Billy, in mail, 2026-12-01" },
  ]);
  expect(JSON.stringify(audit)).not.toContain("save fix");
});

test("a finished thread, an unknown thread and an unknown chat are left alone", async () => {
  const w = await world();
  const before = w.entries().length;
  expect(await w.run({ thread: "t9" })).toEqual({ outcome: "already_finished" });
  expect(await w.run({ thread: "t404" })).toEqual({ outcome: "not_found" });
  expect(await w.run({ chat: "e".repeat(64) })).toEqual({ outcome: "refused: no such chat" });
  expect(w.entries().length).toBe(before);
  expect(w.entries(OTHER)).toEqual([]);
});

test("the chat can be named by its key too, and bad inputs are refused before anything is read", async () => {
  const w = await world();
  expect(await w.run({ chat: KEY })).toEqual({ outcome: "closed" });
  for (const bad of [{ owner: "jhon" }, { owner: "@x\nmore" }, { thread: "112" }, { chat: "../x" }, { reason: "x" }, { reason: "two\nlines" }]) {
    expect((await w.run(bad)).outcome).toMatch(/^refused: /);
  }
});

test("the rules alone: owners, lines and the entry", () => {
  const ok = { chat: KEY, thread: "t1", owner: "@jhon", reason: "done here", ranBy: "dev", approvedBy: "Billy" };
  expect(closeProblem(ok)).toBeNull();
  expect(closeProblem({ ...ok, owner: "dropped" })).toBeNull();
  expect(closeProblem({ ...ok, owner: "@" + "a".repeat(41) })).not.toBeNull();
  expect(closingEntry([], "t1", "@jhon", "r", AT)).toEqual({ outcome: "not_found" });
  const entry = closingEntry([{ kind: "thread", thread: "t1", at: AT + 5, status: "open" }], "t1", "dropped", " r ", AT);
  expect(entry).toEqual({ outcome: "closed", entry: { v: 1, id: `thclose${AT + 5}t1x`, at: AT + 6, kind: "thread", thread: "t1", status: "finished", owner: "dropped", description: "r" } });
});
