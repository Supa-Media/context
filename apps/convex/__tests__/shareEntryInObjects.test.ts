/**
 * A share's note found through the workspace object (`lib/shares/objectEntry.ts`): the object's answer is where the
 * read goes, and a silent object refuses the read, with no other copy asked. The answer is a locator only: visibility
 * is still decided at `team` scope by the read that follows.
 *
 * The object is replaced by a stand in (`objects`), which records every question it is asked. The rest of the read
 * path is real: the action, the credential barrier, the `S3Store` over a `fetch` stub, the privacy engine.
 *
 * Sabotage (temporary local edits, reverted): answer the minted path where the object is silent and the silent case
 * fails; clear the id where it is silent (`stampFromObjects`) and the last case fails.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { objectMoved } from "./rowEdits.helpers";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { PRIVACY_KEY } from "../functions/lib/privacy";
import { encryptSecret, requireKeyset } from "../functions/lib/crypto";
import { memoryS3, type MemoryS3 } from "./storeStub.helpers";
import {
  FAKE_STORAGE,
  asUser,
  captureError,
  createUser,
  createWorkspace,
  errorCode,
  setupTest,
  type TestConvex,
  copyTree,
} from "./fixtures.helpers";
import { renderPrivacyManifest } from "./seededRules.helpers";
import { setTier } from "./rowAccess.helpers";

/** Where the object says the note is (`null`: no live row of that kind), or that it does not answer. */
const objects = vi.hoisted(() => ({ silent: false, path: null as string | null, asked: [] as { noteId: string; kind: string }[] }));
const ID = "0199b000-0000-7000-8000-000000000001";

vi.mock("../functions/lib/nodes/objectFacts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../functions/lib/nodes/objectFacts")>()),
  objectPathOf: async (_ctx: unknown, _ws: unknown, noteId: string, kind: string) => {
    objects.asked.push({ noteId, kind });
    if (objects.silent) throw new Error("the object is unreachable");
    return objects.path;
  },
  objectRowAt: async () => {
    if (objects.silent) throw new Error("the object is unreachable");
    return { kind: "file", noteId: ID };
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  objects.silent = false;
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
  await setTier(t, { workspaceId, path: "1-projects", visibility: "team" });
  return { t, owner, lk, workspaceId, backend };
}

async function idOf(f: Fixture, token: string): Promise<string | undefined> {
  return await f.t.run(async (ctx) => (await ctx.db.query("noteShares").withIndex("by_token", (q) => q.eq("token", token)).unique())?.entryNoteId);
}

async function shareEntry(f: Fixture): Promise<string> {
  const { token } = await asUser(f.t, f.owner).mutation(api.functions.shares.createShare, {
    workspaceId: f.workspaceId,
    path: ENTRY,
    recipient: "@lk",
  });
  await vi.waitFor(async () => expect(await idOf(f, token)).toBe(ID));
  return token;
}

function move(f: Fixture, from: string, to: string) {
  return objectMoved(f.t, f.workspaceId, f.owner, from, to);
}

function authorize(f: Fixture, token: string) {
  return f.t.query(internal.functions.shares.authorizeShareRead, { actorUserId: f.lk, token });
}

function read(f: Fixture, token: string) {
  return asUser(f.t, f.lk).action(api.functions.shares.readSharedNote, { token });
}

describe("a share reads its note where the object says it is", () => {
  test("the answer carries the note's id and kind, and only its minted path", async () => {
    const f = await fixture();
    const token = await shareEntry(f);
    expect(await authorize(f, token)).toMatchObject({ entryPath: ENTRY, objectEntry: { noteId: ID, kind: "file" } });
  });

  test("the object names a path: the read reads the note there", async () => {
    const f = await fixture();
    const token = await shareEntry(f);
    // Convex's copy still says ENTRY; the object says the note is at OBJECT_COPY.
    objects.path = OBJECT_COPY;
    const result = await read(f, token);
    expect(result.path).toBe(OBJECT_COPY);
    expect(result.text).toContain("# Copy the object points at");
    expect(objects.asked).toEqual([{ noteId: ID, kind: "file" }]);
  });

  test("the object holds no such note: the minted path goes through the ledger", async () => {
    const f = await fixture();
    const token = await shareEntry(f);
    await move(f, ENTRY, MOVED);
    const result = await read(f, token);
    expect(result.path).toBe(MOVED);
    expect(result.text).toContain("# Chapter transition");
  });

  test("a silent object refuses the read, and its daily pass keeps the id", async () => {
    const f = await fixture();
    const token = await shareEntry(f);
    objects.silent = true;
    expect(errorCode(await captureError(() => read(f, token)))).toBe("NOT_SERVED");
    await f.t.action(internal.functions.shares.liveEntry, { repair: true });
    expect(await idOf(f, token)).toBe(ID);
  });
});
