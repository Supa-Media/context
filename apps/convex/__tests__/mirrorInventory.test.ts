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
