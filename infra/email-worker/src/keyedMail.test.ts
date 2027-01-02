/**
 * Mail into a workspace's own object (`docs/decisions/storage-and-credentials/notes-by-id.md`): the real object, over
 * in-memory SQLite. A capture's note gets a new id, its text goes to that id's key, and the object makes its row.
 * Convex's copy of the tree, stopped since 2026-12-26, is never asked.
 *
 * Sabotage: drop `idLayout` from `storeFor` in `index.ts` and the first case fails; take the job carry out of
 * `objectIdHooks.js` `lookup` and the first and third fail.
 *
 * Every test runs offline, and every value here is obviously fake.
 */
import { workspaceObject } from "./__tests__/objectWorld";
import { describe, expect, it, vi } from "vitest";
import { handleEmail, type Env, type InboundMessage } from "./index";
import { AUTHSERV, rawMessage, streamOf } from "./fixtures.test-helpers";

const ENV: Env = {
  CONTROL_PLANE_URL: "https://control-plane.test",
  EMAIL_WORKER_SECRET: "not-a-real-secret",
  INGEST_DOMAIN: "context.lc",
  AUTH_SERVICE_ID: AUTHSERV,
  OPERATIONS_MAILBOX: "ops@example.com",
  MAX_MESSAGE_BYTES: "5000000",
  NATIVE_BINDINGS: "TEST_BUCKET",
};

const NOTE_KEY = /^notes\/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.md$/;

/** An in-memory R2 binding, wrapped by the real adapter the Worker builds. */
function bucketStub() {
  const objects = new Map<string, string>();
  return {
    objects,
    async get(key: string) {
      if (!objects.has(key)) return null;
      return { etag: "e1", text: async () => objects.get(key)! };
    },
    async put(key: string, value: string | Uint8Array) {
      objects.set(key, typeof value === "string" ? value : new TextDecoder().decode(value));
      return { etag: `e${objects.size}` };
    },
    async delete(key: string) {
      objects.delete(key);
    },
    async list() {
      return { objects: [], truncated: false };
    },
  };
}

const RESOLUTION = {
  ticket: "ticket-1",
  context: { kind: "personal" as const, path: "fixture-person-1" },
  targetFolder: "0-inbox/",
  attachmentPolicy: "list",
  maxMessageBytes: 5_000_000,
  policy: { allowedSenders: ["alice@example.com"], allowedDomains: [], allowAnySender: false },
};

function controlPlane(workspaceId: string | null = "ws-1") {
  const calls: string[] = [];
  return {
    calls,
    async resolveIngestion() {
      calls.push("resolve");
      return RESOLUTION;
    },
    async getBinding() {
      calls.push("binding");
      return {
        binding: {
          ...(workspaceId === null ? {} : { workspaceId }),
          provider: "r2-binding",
          bindingName: "TEST_BUCKET",
          capabilities: { conditionalWrite: true, conditionalCreate: true },
          notesHome: "object",
          status: "active",
        },
        noteCap: null,
        noteCount: null,
        managedEncryption: null,
        encryptionKey: null,
      };
    },
    async record(_ticket: string, outcome: string) {
      calls.push(outcome);
    },
  };
}

function inbound(raw: Uint8Array, from: string) {
  const observed = { rejected: [] as string[] };
  const message: InboundMessage = {
    to: "fixture-person-1@context.lc",
    from,
    raw: streamOf(raw),
    rawSize: raw.length,
    setReject(reason) {
      observed.rejected.push(reason);
    },
    async forward() {},
  };
  return { message, observed };
}

type World = Awaited<ReturnType<typeof workspaceObject>>;

async function deliver(world: Pick<World, "env"> | null, { raw = rawMessage(), from = "alice@example.com", plane = controlPlane() } = {}) {
  const { message, observed } = inbound(raw, from);
  await handleEmail(message, { ...ENV, TEST_BUCKET: bucketStub(), ...(world?.env ?? {}) } as never, {
    controlPlane: plane as never,
    now: () => new Date("2026-10-15T09:00:00.000Z"),
    nonce: () => "0123456789abcdef",
  });
  return { ...observed, calls: plane.calls };
}

describe("mail into the workspace's own object", () => {
  it("lands at its id key with its row, in the folder doing the Inbox's job now", async () => {
    const world = await workspaceObject();
    expect((await deliver(world)).rejected).toEqual([]);
    const notes = world.notes();
    expect(notes).toHaveLength(1);
    expect(notes[0]!.key).toMatch(NOTE_KEY);
    expect(notes[0]!.path).toMatch(/^Capture\/email\/[0-9a-f]{24}\.md$/);
    expect(await world.text(notes[0]!.key)).toContain("alice@example.com");
  });

  it("makes the Inbox where no folder does its job", async () => {
    const world = await workspaceObject({ projects: "projects" });
    expect((await deliver(world)).rejected).toEqual([]);
    expect(world.notes().map(({ path }) => path)).toEqual([expect.stringMatching(/^0-inbox\/email\//)]);
  });

  it("a duplicate delivery of the same message is accepted and adds no second note", async () => {
    const world = await workspaceObject();
    await deliver(world);
    const again = await deliver(world);
    expect(again.rejected).toEqual([]);
    expect(again.calls).toContain("duplicate");
    expect(world.notes()).toHaveLength(1);
  });

  it("refuses a sender the owner does not admit before the object is asked anything", async () => {
    const world = await workspaceObject();
    const observed = await deliver(world, { raw: rawMessage({ from: "bob@example.com" }), from: "bob@example.com" });
    expect(observed.rejected).toHaveLength(1);
    expect(world.ops).toEqual([]);
  });

  it("refuses, and keeps no row, when the object can't say what is there or can't make the row", async () => {
    for (const op of ["ws.rows.indexKeys", "ws.facts.rows", "ws.write.adopt"]) {
      const world = await workspaceObject();
      world.fail(op);
      expect((await deliver(world)).rejected, op).toHaveLength(1);
      expect(world.notes(), op).toEqual([]);
    }
  });

  it("refuses without a way to the object, or a workspace to ask", async () => {
    expect((await deliver(null)).rejected).toHaveLength(1);
    const world = await workspaceObject();
    expect((await deliver(world, { plane: controlPlane(null) })).rejected).toHaveLength(1);
    expect(world.notes()).toEqual([]);
  });
});
