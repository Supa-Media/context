import { DatabaseSync } from "node:sqlite";
import { workspaceClient } from "../../../../apps/mcp/src/workspaceStore/api.js";
import { serveWorkspaceStore } from "../../../../apps/mcp/src/workspaceStore/serve.js";
import { workspaceRows } from "../../../../apps/mcp/src/workspaceStore/rows.js";
import { workspaceMembers } from "../../../../apps/mcp/src/workspaceStore/members.js";
import { workspaceAccess } from "../../../../apps/mcp/src/workspaceStore/accessRows.js";
import { workspaceFacts } from "../../../../apps/mcp/src/workspaceStore/facts.js";
import { mirrorOutbox } from "../../../../apps/mcp/src/workspaceStore/mirrorOutbox.js";
import { texObjects } from "../../../../apps/mcp/src/texStore/objects.js";
import { handleEmail, type Env } from "../index";
import { BINDING, ENV, bucketStub, controlPlaneStub, inbound, type StubOptions, type StubbedControlPlane } from "../workerHarness.test-helpers";

/** One workspace's own object, the real one over in-memory SQLite, holding `folders` (path to the job it does). */
export async function workspaceObject(folders: Record<string, string | null> = { Capture: "inbox" }) {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(query: string, ...binds: unknown[]) {
      const statement = db.prepare(query);
      const rows = /^\s*SELECT/i.test(query) ? statement.all(...(binds as never[])) : (statement.run(...(binds as never[])), []);
      return { toArray: () => rows };
    },
  };
  const objects = texObjects(sql);
  const ops: string[] = [];
  let down: string | null = null;
  const store = {
    sql,
    objects,
    facts: workspaceFacts(sql, objects),
    rows: workspaceRows(sql),
    members: workspaceMembers(sql),
    access: workspaceAccess(sql),
    mirror: mirrorOutbox(sql),
    transact: (work: () => unknown) => work(),
    mirrorSoon: () => {},
    now: () => 1_791_450_000_000,
  };
  const env = {
    WORKSPACE_STORE: {
      idFromName: (name: string) => ({ name }),
      get: () => ({
        fetch: async (request: Request) => {
          const { op } = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}"));
          ops.push(op);
          if (op === down) return new Response(null, { status: 500 });
          return await serveWorkspaceStore(store as never, request);
        },
      }),
    },
  };
  const client = workspaceClient(env as never, "ws-1")!;
  const made = Object.entries(folders).map(([path, role], n) => ({ id: `row-${n}`, noteId: null, path, kind: "folder", role, storageKey: null, etag: null, size: null, collaborates: false, uploaded: 1, at: 1 }));
  if (made.length > 0) await client.rows.put(made as never);
  await client.apply({ rules: { member: RULES, guest: RULES } } as never);
  await client.markBackfilled(1);
  await client.setHome("object");
  ops.length = 0;
  return {
    env,
    ops,
    fail: (op: string | null) => { down = op; },
    notes: () => db.prepare("SELECT path, storage_key AS key FROM ws_rows WHERE gone = 0 AND kind = 'file' ORDER BY path").all() as { path: string; key: string }[],
    text: async (key: string) => await (await client.bodies.get(key))?.text(),
  };
}

const RULES = { etag: "m.1", accessVersion: 1, folders: [], notes: [] };

// Redeliveries reuse the same object, including its note IDs and bodies.
const worlds = new WeakMap<StubbedControlPlane, Awaited<ReturnType<typeof workspaceObject>>>();

export async function run(
  raw: Uint8Array,
  {
    env = ENV,
    to = "fixture-person-1@context.lc",
    from = "alice@example.com",
    bucket = bucketStub(),
    stub = {},
    plane,
    fail,
    meter,
  }: {
    env?: Env;
    to?: string;
    from?: string;
    bucket?: ReturnType<typeof bucketStub>;
    stub?: StubOptions;
    /** The control plane of an earlier run, so a redelivery meets the same tree. */
    plane?: StubbedControlPlane;
    fail?: "read" | "write";
    meter?: { read: number };
  } = {},
) {
  const { message, observed } = inbound(raw, to, from, meter);
  const binding = stub.binding === null ? null : { ...BINDING, ...stub.binding, notesHome: "object" };
  const controlPlane = plane ?? controlPlaneStub({ ...stub, binding });
  let world = worlds.get(controlPlane);
  if (!world) {
    world = await workspaceObject({});
    worlds.set(controlPlane, world);
  }
  world.fail(fail === "read" ? "ws.rows.indexKeys" : fail === "write" ? "ws.write.adopt" : null);
  const fullEnv: Env = { ...env, TEST_BUCKET: bucket, ...world.env };
  let threw: unknown = null;
  try {
    await handleEmail(message, fullEnv, {
      controlPlane,
      now: () => new Date("2026-08-26T09:00:00.000Z"),
      nonce: () => "0123456789abcdef",
    });
  } catch (error) {
    threw = error;
  }
  const notes = new Map<string, string>();
  for (const { path, key } of world.notes()) {
    const text = await world.text(key);
    if (text !== undefined) notes.set(path, text);
  }
  return { observed, bucket, threw, controlPlane, notes };
}
