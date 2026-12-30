/** Only made-up rows. The existing parity action reaches the real object via a local door. */
import { afterEach, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import { workspaceAccess } from "../../mcp/src/workspaceStore/accessRows.js";
import { mirrorOutbox } from "../../mcp/src/workspaceStore/mirrorOutbox.js";
import { workspaceMarks } from "../../mcp/src/workspaceStore/marks.js";
import { workspaceRows } from "../../mcp/src/workspaceStore/rows.js";
import { serveWorkspaceStore } from "../../mcp/src/workspaceStore/serve.js";
import { durableSqlite } from "../../mcp/test/durableSqlite.mjs";
import { world } from "./objectAccessMirror.helpers";
import { putOnObject } from "./treeCopyStop.helpers";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const inspect = { only: "acme", inventoryOnly: true };
const parity = internal.functions.workspaceObjects.parity;
const copies = internal.functions.workspaceObjectsRows;

test("inventory cannot run a sweep or switch homes, and refuses a non-authoritative object", async () => {
  const { t } = await world();
  for (const args of [{ inventoryOnly: true }, { ...inspect, switchClean: true }, { ...inspect, cursor: "page" }]) {
    expect(await t.action(parity, args)).toMatchObject({ refused: "ONE_WORKSPACE_READ_ONLY", done: true });
  }
  expect(await t.action(parity, inspect)).toMatchObject({ refused: "INCOMPLETE_COPY", done: true });
});

test("a stopped copy produces only counts, never parity evidence, and an unsettled mirror refuses", async () => {
  const { t, ws } = await world();
  await putOnObject(t, ws);
  await t.mutation(copies.recordHome, { workspaceId: ws, home: "object", now: 2, markPriorStop: true });
  const before = await t.query(copies.recordFor, { workspaceId: ws });
  const { sql, transact } = durableSqlite();
  const store = { sql, transact, rows: workspaceRows(sql), access: workspaceAccess(sql), mirror: mirrorOutbox(sql), marks: workspaceMarks(sql) };
  store.rows.setHome("object");
  store.rows.put([{ id: "secret-row", kind: "file", path: "private.md", at: 1 }]);
  store.access.put({ version: 1, rows: [], pending: [], granters: true, dated: true, accounts: false, moving: 0, sealsChats: false });
  vi.stubEnv("GATEWAY_SECRET", "test-secret");
  vi.stubEnv("STORAGE_MOVER_ORIGIN", "https://gateway.example.invalid");
  const ops: string[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const call = new Headers(init.headers).get("x-tex-call")!;
    ops.push(JSON.parse(decodeURIComponent(call)).op);
    return await serveWorkspaceStore(store, new Request("https://gateway.example.invalid/door", {
      method: "POST", headers: { "x-tex-call": call }, body: init.body,
    }));
  });
  const answer = await t.action(parity, inspect);
  expect(answer).toMatchObject({ done: true, clean: 0, switched: 0, inventory: { rows_extra: 3, rows_missing: 1 } });
  expect(JSON.stringify(answer)).not.toMatch(/acme|private|\.md|secret-row/);
  expect(ops).toEqual(["ws.rows.mirrorInventory"]);
  const sweep = await t.action(parity, { inventoryAll: true });
  expect(sweep).toMatchObject({
    workspaces: 2, clean: 0, switched: 0, done: true, cursor: "",
    inventory: { workspaces: 2, checked: 1, incompleteCopy: 1, unverified: 0, changed: 1, rows_extra: 3, rows_missing: 1 },
  });
  expect(JSON.stringify(sweep)).not.toMatch(/acme|private|\.md|secret-row|seq|Version/);
  expect(ops).toEqual(["ws.rows.mirrorInventory", "ws.rows.mirrorInventory"]);
  store.mirror.enqueue(String(ws), { op: "wrote", record: {}, objectAt: 2 }, 2);
  expect(await t.action(parity, inspect)).toMatchObject({ refused: "UNVERIFIED", done: true });
  expect(await t.query(copies.recordFor, { workspaceId: ws })).toEqual(before);
});

test("an older or malformed report never becomes inventory evidence", async () => {
  const { t, ws } = await world();
  await putOnObject(t, ws);
  vi.stubEnv("GATEWAY_SECRET", "test-secret");
  vi.stubEnv("STORAGE_MOVER_ORIGIN", "https://gateway.example.invalid");
  for (const report of [
    { served: true, incomplete: true, policyChanged: false },
    { served: true, verified: true, policyChanged: false, seq: "private/path" },
  ]) {
    vi.stubGlobal("fetch", async () => Response.json(report));
    const answer = await t.action(parity, inspect);
    expect(answer.refused).toBe("UNVERIFIED");
    expect(answer.inventory).toBeUndefined();
    expect(JSON.stringify(answer)).not.toContain("private/path");
  }
});

test("the metadata walk cannot switch homes and counts each unbound workspace once", async () => {
  const { t, ws } = await world();
  for (const extra of [{ only: "acme" }, { switchClean: true }, { inventoryOnly: true }]) {
    await expect(t.action(parity, { inventoryAll: true, ...extra })).rejects.toThrow("INCOMPATIBLE_INVENTORY_OPTIONS");
  }
  await t.run(async ctx => {
    const { _id, _creationTime, ...original } = (await ctx.db.get(ws))!;
    for (let i = 0; i < 8; i++) await ctx.db.insert("workspaces", { ...original, slug: "inventory-" + i });
  });
  const page = await t.action(parity, { inventoryAll: true });
  expect(page).toMatchObject({ done: false, inventory: { workspaces: 8, incompleteCopy: 8 } });
  const last = await t.action(parity, { inventoryAll: true, cursor: page.cursor });
  expect(last).toMatchObject({ done: true, inventory: { workspaces: 2, incompleteCopy: 2 } });
});

test("unrecognized failure categories never become public keys", async () => {
  const { t, ws } = await world();
  await putOnObject(t, ws);
  vi.stubEnv("GATEWAY_SECRET", "test-secret");
  vi.stubEnv("STORAGE_MOVER_ORIGIN", "https://gateway.example.invalid");
  for (const reason of ["outbox", "datesEmpty", "bothWithGrants", "private/path"]) {
    vi.stubGlobal("fetch", async () => Response.json({ served: false, reason }));
    const page = await t.action(parity, { inventoryAll: true });
    expect(page).toMatchObject({ inventory: { checked: 0, unverified: 1, [reason === "private/path" ? "unknownReport" : reason]: 1 } });
    expect(JSON.stringify(page)).not.toContain("private/path");
  }
});

test("a missing or failing door stays distinct from an unrecognized report", async () => {
  const { t, ws } = await world();
  await putOnObject(t, ws);
  vi.stubEnv("GATEWAY_SECRET", "");
  const check = async () => {
    const result = await t.action(parity, { inventoryAll: true });
    expect(result).toMatchObject({ inventory: { doorFailure: 1, unknownReport: 0, unverified: 1 } });
    expect(JSON.stringify(result)).not.toContain("private");
  };
  await check();
  vi.stubEnv("GATEWAY_SECRET", "test-secret");
  vi.stubEnv("STORAGE_MOVER_ORIGIN", "https://gateway.example.invalid");
  vi.stubGlobal("fetch", async () => { throw new Error("private"); });
  await check();
});

test("structure counts stay outside verified results, even when all rows match", async () => {
  const { t, ws } = await world();
  await putOnObject(t, ws);
  vi.stubEnv("GATEWAY_SECRET", "test-secret");
  vi.stubEnv("STORAGE_MOVER_ORIGIN", "https://gateway.example.invalid");
  const zero = { missing: 0, changed: 0, extra: 0 };
  const clean = { rows: zero, settings: zero, grants: zero, pending: zero, policyChanged: false,
    tombstones: 0, refused: 0, moves: 0, leftOut: 0, private: "private/path" };
  const refusal = { served: false, reason: "bothEmpty", structure: clean };
  for (const [report, compared, missing] of [
    [refusal, 1, 0],
    [{ ...refusal, reason: "datesEmpty", structure: { ...clean, rows: { ...zero, missing: 2 } } }, 1, 2],
    [{ ...refusal, reason: "bothWithGrants" }, 0, 0],
    [{ ...refusal, verified: true }, 0, 0],
    [{ ...refusal, structure: { ...clean, grants: { ...zero, changed: 1 } } }, 0, 0],
    [{ ...refusal, structure: { ...clean, rows: { ...zero, extra: -1 } } }, 0, 0],
    [{ ...refusal, structure: { ...clean, pending: null } }, 0, 0],
  ] as const) {
    vi.stubGlobal("fetch", async () => Response.json(report));
    const page = await t.action(parity, { inventoryAll: true });
    expect(page).toMatchObject({ clean: 0, switched: 0, inventory: {
      checked: 0, unverified: 1, changed: 0, rows_missing: 0,
      structureCompared: compared, structureChanged: Number(missing > 0), structure_rows_missing: missing,
    } });
    expect(JSON.stringify(page)).not.toContain("private/path");
    const single = await t.action(parity, inspect);
    expect(single.refused).toBe("UNVERIFIED");
    expect(single.inventory).toBeUndefined();
    expect(single).not.toHaveProperty("structure");
  }
});
