/**
 * A share's note found through the workspace object (`files.share-cards-in-objects`), both flag states.
 *
 * With the flag off nothing changes: the read answer has no `objectEntry`, the object is never asked, and a moved
 * note is found through Convex's tree copy by id. With the flag on the read action asks the object for the note's
 * place (`lib/shares/objectEntry.ts`) and only falls back to Convex's `liveEntry` where the object cannot answer.
 * The object's answer is a locator only: visibility is still decided at `team` scope by the read that follows.
 *
 * The object is replaced by a stand in (`objects`), which records every question it is asked. The rest of the read
 * path is real: the action, the credential barrier, the `S3Store` over a `fetch` stub, the privacy engine.
 *
 * Sabotage (temporary local edits, reverted): ignoring the flag in `authorizeShareReadHandler` makes the flag-off
 * "no objectEntry" case fail; dropping the `served` check in `withObjectEntry` makes the not-served case fail.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { PRIVACY_KEY } from "../functions/lib/privacy";
import { encryptSecret, requireKeyset } from "../functions/lib/crypto";
import { SHARE_CARDS_IN_OBJECTS_FLAG, withObjectEntry } from "../functions/lib/shares/objectEntry";
import { memoryS3, type MemoryS3 } from "./storeStub.helpers";
import { turnOnFlagFor } from "./featureFlags.helpers";
import {
  FAKE_STORAGE,
  asUser,
  createUser,
  createWorkspace,
  setupTest,
  type TestConvex,
  copyTree,
} from "./fixtures.helpers";
import { renderPrivacyManifest } from "./seededRules.helpers";

/** What the stand in object answers, and every question it was asked. */
const objects = vi.hoisted(() => ({
  /** `client`: the object answers; `unserved`: it says not served; `throws`: the call fails; `absent`: no client at all. */
  mode: "client" as "client" | "unserved" | "throws" | "absent",
  /** The path it answers with (`null`: no live row of that kind). */
  path: null as string | null,
  asked: [] as { noteId: string; kind: string }[],
}));

vi.mock("../functions/lib/nodes/objectTreeStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../functions/lib/nodes/objectTreeStore")>();
  return {
    ...real,
    objectTreeClient: async () => {
      if (objects.mode === "absent") return null;
      return {
        shares: {
          entry: async (request: { noteId: string; kind: string }) => {
            objects.asked.push(request);
            if (objects.mode === "throws") throw new Error("the object is unreachable");
            if (objects.mode === "unserved") return { served: false };
            return { served: true, path: objects.path };
          },
        },
      };
    },
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  objects.mode = "client";
  objects.path = null;
  objects.asked = [];
});

const ENTRY = "1-projects/transition/overview.md";
const MOVED = "1-projects/transition/summary.md";
const OBJECT_COPY = "1-projects/transition/from-object.md";

interface Fixture {
  t: TestConvex;
  owner: Id<"users">;
  lk: Id<"users">;
  workspaceId: Id<"workspaces">;
  backend: MemoryS3;
}

async function fixture(): Promise<Fixture> {
  const t = setupTest();
  const owner = await createUser(t, "owner@example.invalid");
  const lk = await createUser(t, "lk@example.invalid");
  const workspaceId = await createWorkspace(t, owner, "atlas");
  await createWorkspace(t, lk, "lk");

  const backend = memoryS3(FAKE_STORAGE.bucket);
  backend.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
  backend.seed("index.md", "# Context\n");
  backend.seed(ENTRY, "# Chapter transition\n");
  backend.seed(OBJECT_COPY, "# Copy the object points at\n");
  vi.stubGlobal("fetch", backend.fetchImpl);

  const encryptedSecretAccessKey = await encryptSecret(FAKE_STORAGE.secretAccessKey, requireKeyset(), { workspaceId });
  await t.run((ctx) =>
    ctx.db.insert("storageBindings", {
      workspaceId,
      provider: FAKE_STORAGE.provider,
      endpoint: FAKE_STORAGE.endpoint,
      region: FAKE_STORAGE.region,
      bucket: FAKE_STORAGE.bucket,
      accessKeyId: FAKE_STORAGE.accessKeyId,
      encryptedSecretAccessKey,
      capabilities: { conditionalWrite: true },
      status: "connected" as const,
      lastVerifiedAt: Date.now(),
      boundBy: owner,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );
  await copyTree(t, workspaceId);
  await asUser(t, owner).action(api.functions.files.setDirectoryVisibility, { workspaceId, path: "1-projects", visibility: "team" });
  return { t, owner, lk, workspaceId, backend };
}

async function shareEntry(f: Fixture): Promise<string> {
  const { token } = await asUser(f.t, f.owner).mutation(api.functions.shares.createShare, {
    workspaceId: f.workspaceId,
    path: ENTRY,
    recipient: "@lk",
  });
  return token;
}

function move(f: Fixture, from: string, to: string) {
  return asUser(f.t, f.owner).action(api.functions.files.moveEntry, { workspaceId: f.workspaceId, from, to });
}

function authorize(f: Fixture, token: string) {
  return f.t.query(internal.functions.shares.authorizeShareRead, { actorUserId: f.lk, token });
}

function read(f: Fixture, token: string) {
  return asUser(f.t, f.lk).action(api.functions.shares.readSharedNote, { token });
}

describe("flag off: the answer is today's", () => {
  test("no objectEntry key, a moved note found by id, and the object never asked", async () => {
    const f = await fixture();
    await f.t.run((ctx) => ctx.db.insert("featureFlags", { flagId: SHARE_CARDS_IN_OBJECTS_FLAG, mode: "off", updatedAt: 0, updatedBy: f.owner }));
    const token = await shareEntry(f);
    await move(f, ENTRY, MOVED);

    const grant = await authorize(f, token);
    expect(grant).not.toBeNull();
    expect(grant).not.toHaveProperty("objectEntry");
    expect(grant!.entryPath).toBe(MOVED);
    expect(grant!.byId).toBe(true);

    const result = await read(f, token);
    expect(result.path).toBe(MOVED);
    expect(objects.asked).toEqual([]);
  });
});

describe("flag on", () => {
  test("the answer carries the note's id and kind, and no path yet", async () => {
    const f = await fixture();
    await turnOnFlagFor(f.t, SHARE_CARDS_IN_OBJECTS_FLAG, f.owner);
    const token = await shareEntry(f);

    const grant = await authorize(f, token);
    expect(grant!.objectEntry).toBeDefined();
    expect(grant!.objectEntry!.kind).toBe("file");
    expect(grant!.entryPath).toBe(ENTRY);
    expect(grant!.byId).toBe(false);
  });

  test("the object serves a path: the read reads the note there", async () => {
    const f = await fixture();
    await turnOnFlagFor(f.t, SHARE_CARDS_IN_OBJECTS_FLAG, f.owner);
    const token = await shareEntry(f);
    // Convex's copy still says ENTRY; the object says the note is at OBJECT_COPY.
    objects.path = OBJECT_COPY;

    const result = await read(f, token);
    expect(result.path).toBe(OBJECT_COPY);
    expect(result.text).toContain("# Copy the object points at");
    expect(objects.asked).toHaveLength(1);
    expect(objects.asked[0]!.kind).toBe("file");
  });

  test("the object answers null: the minted path goes through the ledger, as Convex's fallback does", async () => {
    const f = await fixture();
    await turnOnFlagFor(f.t, SHARE_CARDS_IN_OBJECTS_FLAG, f.owner);
    const token = await shareEntry(f);
    await move(f, ENTRY, MOVED);
    objects.path = null;

    const result = await read(f, token);
    expect(result.path).toBe(MOVED);
    expect(result.text).toContain("# Chapter transition");
    expect(objects.asked).toHaveLength(1);
  });

  test("the object not served: Convex answers, the same as flag off", async () => {
    const f = await fixture();
    await turnOnFlagFor(f.t, SHARE_CARDS_IN_OBJECTS_FLAG, f.owner);
    const token = await shareEntry(f);
    await move(f, ENTRY, MOVED);
    objects.mode = "unserved";

    const result = await read(f, token);
    expect(result.path).toBe(MOVED);
    expect(result.text).toContain("# Chapter transition");
    expect(objects.asked).toHaveLength(1);
  });

  test("the object call throws: Convex answers, the same as flag off", async () => {
    const f = await fixture();
    await turnOnFlagFor(f.t, SHARE_CARDS_IN_OBJECTS_FLAG, f.owner);
    const token = await shareEntry(f);
    await move(f, ENTRY, MOVED);
    objects.mode = "throws";

    const result = await read(f, token);
    expect(result.path).toBe(MOVED);
    expect(result.text).toContain("# Chapter transition");
  });

  test("no object client at all: Convex answers, the same as flag off", async () => {
    const f = await fixture();
    await turnOnFlagFor(f.t, SHARE_CARDS_IN_OBJECTS_FLAG, f.owner);
    const token = await shareEntry(f);
    await move(f, ENTRY, MOVED);
    objects.mode = "absent";

    const result = await read(f, token);
    expect(result.path).toBe(MOVED);
    expect(objects.asked).toEqual([]);
  });
});

describe("withObjectEntry", () => {
  const base = {
    shareId: "share" as never,
    workspaceId: "ws" as never,
    entryPath: ENTRY,
    byId: false,
    entryKind: "note" as const,
    collecting: false,
    openToAnyone: false,
    addressedToPerson: true,
    editableInContext: null,
  };

  function ctxWith(liveEntry: { path: string; byId: boolean } | null) {
    const runQuery = vi.fn(async () => liveEntry);
    return { ctx: { runQuery } as never, runQuery };
  }

  test("a grant with no objectEntry is returned as it is", async () => {
    const { ctx, runQuery } = ctxWith(null);
    const grant = { ...base };
    const resolved = await withObjectEntry(ctx, grant as never);
    expect(resolved).toBe(grant);
    expect(runQuery).not.toHaveBeenCalled();
  });

  test("an object that does not serve falls back to Convex's liveEntry", async () => {
    objects.mode = "unserved";
    const { ctx, runQuery } = ctxWith({ path: MOVED, byId: true });
    const resolved = await withObjectEntry(ctx, { ...base, objectEntry: { noteId: "n1", kind: "file" } } as never);
    expect(resolved).toEqual({ ...base, entryPath: MOVED, byId: true });
    expect(runQuery).toHaveBeenCalledTimes(1);
  });

  test("an object that serves no live row keeps the minted path, unforwarded by id", async () => {
    objects.mode = "client";
    objects.path = null;
    const { ctx, runQuery } = ctxWith({ path: MOVED, byId: true });
    const resolved = await withObjectEntry(ctx, { ...base, objectEntry: { noteId: "n1", kind: "file" } } as never);
    expect(resolved).toEqual({ ...base, entryPath: ENTRY, byId: false });
    expect(runQuery).not.toHaveBeenCalled();
  });

  test("a throwing object falls back to Convex's liveEntry and drops objectEntry", async () => {
    objects.mode = "throws";
    const { ctx, runQuery } = ctxWith({ path: MOVED, byId: true });
    const resolved = await withObjectEntry(ctx, { ...base, objectEntry: { noteId: "n1", kind: "file" } } as never);
    expect(resolved).toEqual({ ...base, entryPath: MOVED, byId: true });
    expect(resolved).not.toHaveProperty("objectEntry");
    expect(runQuery).toHaveBeenCalledTimes(1);
  });
});
