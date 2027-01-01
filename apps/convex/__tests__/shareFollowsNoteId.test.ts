/**
 * A share follows its note by the note's stable id (`lib/shares/entryNote.ts`).
 *
 * The same bucket-backed fixture as `shareSurvivesMove.test.ts`, with the
 * access rows judging, and with the forwarding ledger wiped where a test says
 * so: what these pin is that the id alone carries a link to its note, and that
 * nothing at the old path can borrow it.
 *
 * Sabotage (run by hand, each must fail a test here):
 *  - resolve by `entryPath` again in `authorizeShareReadHandler` (ignore the
 *    id): "a renamed note opens with no forwarding left" fails;
 *  - forward the id-resolved path through the ledger anyway: "a note that moved
 *    away does not lend its old path's ledger entry to the note now there" fails;
 *  - drop the stamp at mint: "a new link carries its note's id" fails;
 *  - have the repair re-derive every recent link from its path: "keeps the id where it was right" fails;
 *  - forward an unstamped link by the whole ledger (`since: 0`): "before its stamp lands" fails.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { objectMoved, objectTrashed } from "./rowEdits.helpers";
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
import { nodeAt as treeNodeAt } from "../functions/lib/nodes/paths";
import { setTier } from "./rowAccess.helpers";

// Each test builds a workspace with a bucket and a copied tree, which takes longer than the default five seconds.
vi.setConfig({ testTimeout: 30_000 });

/** What a public link's reader is told of a path: the file name, no folder (Dev, 2026-12-26). */
const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

afterEach(() => {
  vi.unstubAllGlobals();
});

const ENTRY = "1-projects/transition/overview.md";
const LINKED = "1-projects/transition/proposal.md";
const IMPOSTOR_MARKER = "zzq-impostor-body-marker-7c02-never-shared";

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
  backend.seed(ENTRY, "# Chapter transition\n\nSee [the proposal](proposal.md).\n");
  backend.seed(LINKED, "# Proposal\n\nThe numbers.\n");
  backend.seed("1-projects/transition/home.md", "# Home\n");
  vi.stubGlobal("fetch", backend.fetchImpl);

  const encryptedSecretAccessKey = await encryptSecret(
    FAKE_STORAGE.secretAccessKey,
    requireKeyset(),
    { workspaceId },
  );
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
  // Production's shape: the access rows judge (`nodesPrivacy.heldFor`), so a share reads through them.
  await t.run(async (ctx) => {
    const migration = await ctx.db.query("nodeMigration").first();
    const flags = { accessSource: "rows" as const, privacyAuthority: true };
    if (migration === null) await ctx.db.insert("nodeMigration", { paused: false, updatedAt: 1, ...flags });
    else await ctx.db.patch(migration._id, flags);
    const privacy = await ctx.db
      .query("nodePrivacy")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .first();
    const authorityRow = { etag: "e1", invalid: false, folders: [], notes: [] };
    if (privacy === null) await ctx.db.insert("nodePrivacy", { workspaceId, observedAt: 1, ...authorityRow });
    else await ctx.db.patch(privacy._id, authorityRow);
  });
  await setTier(t, {
    workspaceId,
    path: "1-projects",
    visibility: "team",
  });
  return { t, owner, lk, workspaceId, backend };
}

async function shareEntry(f: Fixture, path: string = ENTRY): Promise<string> {
  const { token } = await asUser(f.t, f.owner).mutation(api.functions.shares.createShare, {
    workspaceId: f.workspaceId,
    path,
    recipient: "@lk",
  });
  await stamped(f, token);
  return token;
}

/** A folder link, which has its own bound — see `folderLink.test.ts`. */
async function shareFolder(f: Fixture, path: string): Promise<string> {
  const made = await asUser(f.t, f.owner).action(api.functions.shares.createLinkShare, {
    workspaceId: f.workspaceId,
    path,
    kind: "folder",
  });
  await stamped(f, made.token);
  return made.token;
}

function read(f: Fixture, who: Id<"users">, token: string, path?: string) {
  return asUser(f.t, who).action(api.functions.shares.readSharedNote, {
    token,
    ...(path === undefined ? {} : { path }),
  });
}

function move(f: Fixture, from: string, to: string) {
  return objectMoved(f.t, f.workspaceId, f.owner, from, to);
}


/** Every forwarding entry this workspace has, gone: the ledger's cap, or a ledger that never recorded the move. */
async function wipeLedger(f: Fixture): Promise<void> {
  await f.t.run(async (ctx) => {
    const rows = await ctx.db.query("forwardingEntries").collect();
    for (const row of rows) if (row.workspaceId === f.workspaceId) await ctx.db.delete(row._id);
  });
}

async function shareRow(f: Fixture, token: string) {
  return await f.t.run(async (ctx) =>
    await ctx.db
      .query("noteShares")
      .withIndex("by_token", (q) => q.eq("token", token))
      .unique(),
  );
}

/** The mint asks the object for the note's id in a job of its own. */
async function stamped(f: Fixture, token: string): Promise<void> {
  await vi.waitFor(async () => expect((await shareRow(f, token))?.entryNoteId).toBeDefined());
}

async function noteIdAt(f: Fixture, path: string): Promise<string | undefined> {
  return await f.t.run(async (ctx) => {
    const row = await treeNodeAt(ctx.db, f.workspaceId, path);
    return row?.noteId;
  });
}

async function teamLink(f: Fixture, path: string = ENTRY): Promise<string> {
  const made = await asUser(f.t, f.owner).action(api.functions.shares.createLinkShare, {
    workspaceId: f.workspaceId,
    path,
    kind: "note",
  });
  await stamped(f, made.token);
  return made.token;
}

describe("a link is stamped with its note's id", () => {
  test("a new link carries its note's id", async () => {
    const f = await fixture();
    const personal = await shareEntry(f);
    const link = await teamLink(f);
    const folder = await shareFolder(f, "1-projects/transition");

    const id = await noteIdAt(f, ENTRY);
    expect(id).toBeDefined();
    expect((await shareRow(f, personal))?.entryNoteId).toBe(id);
    expect((await shareRow(f, link))?.entryNoteId).toBe(id);
    expect((await shareRow(f, folder))?.entryNoteId).toBe(await noteIdAt(f, "1-projects/transition"));
  });
});

describe("the id carries the link", () => {
  test("a renamed note opens with no forwarding left", async () => {
    const f = await fixture();
    const token = await teamLink(f);
    await move(f, ENTRY, "1-projects/transition/summary.md");
    await wipeLedger(f);

    const result = await read(f, f.lk, token);
    expect(result.path).toBe(fileName("1-projects/transition/summary.md"));
    expect(result.entryPath).toBe(fileName("1-projects/transition/summary.md"));
    expect(result.text).toContain("# Chapter transition");
  });

  test("a renamed folder link opens with no forwarding left", async () => {
    const f = await fixture();
    const token = await shareFolder(f, "1-projects/transition");
    await move(f, "1-projects/transition", "1-projects/chapter-transition");
    await wipeLedger(f);

    const entry = await read(f, f.lk, token);
    expect(entry.kind).toBe("folder");
    expect(entry.entryPath).toBe("1-projects/chapter-transition");
    const inside = await read(f, f.lk, token, "1-projects/chapter-transition/overview.md");
    expect(inside.text).toContain("# Chapter transition");
  });

  test("a note that moved away does not lend its old path's ledger entry to the note now there", async () => {
    const f = await fixture();
    // A link on a note that will move away, and later a link on a new note at the same path.
    await move(f, ENTRY, "1-projects/transition/summary.md");
    await asUser(f.t, f.owner).action(api.functions.files.writeNote, {
      workspaceId: f.workspaceId,
      path: ENTRY,
      text: `# The new overview\n\n${IMPOSTOR_MARKER}\n`,
    });
    const token = await teamLink(f, ENTRY);

    // The ledger still says ENTRY went to summary.md. The new link is for the note now at ENTRY.
    const result = await read(f, f.lk, token);
    expect(result.path).toBe(fileName(ENTRY));
    expect(result.text).toContain(IMPOSTOR_MARKER);
  });

  test("a different note later created at the old path is not served, with or without the ledger", async () => {
    const f = await fixture();
    const token = await teamLink(f);
    await move(f, ENTRY, "1-projects/transition/summary.md");
    await asUser(f.t, f.owner).action(api.functions.files.writeNote, {
      workspaceId: f.workspaceId,
      path: ENTRY,
      text: `# Something else entirely\n\n${IMPOSTOR_MARKER}\n`,
    });
    await wipeLedger(f);

    const result = await read(f, f.lk, token);
    expect(result.path).toBe(fileName("1-projects/transition/summary.md"));
    expect(result.text).not.toContain(IMPOSTOR_MARKER);
  });

  test("a link followed into a private folder is absent", async () => {
    const f = await fixture();
    const token = await teamLink(f);
    await move(f, ENTRY, "2-areas/overview.md");
    await wipeLedger(f);
    expect(errorCode(await captureError(() => read(f, f.lk, token)))).toBe("SHARE_UNAVAILABLE");
  });

  test("a trashed note's link is refused", async () => {
    const f = await fixture();
    const token = await teamLink(f);
    await objectTrashed(f.t, f.workspaceId, f.owner, ENTRY);
    expect(errorCode(await captureError(() => read(f, f.lk, token)))).toBe("SHARE_UNAVAILABLE");
  });

  test("an id two live rows hold names neither, and the minted path answers", async () => {
    const f = await fixture();
    const token = await teamLink(f);
    const id = await noteIdAt(f, ENTRY);
    await f.t.run(async (ctx) => {
      const other = await treeNodeAt(ctx.db, f.workspaceId, LINKED);
      await ctx.db.patch(other!._id, { noteId: id });
    });
    const result = await read(f, f.lk, token);
    expect(result.path).toBe(fileName(ENTRY));
  });
});

describe("links minted before the id are stamped", () => {
  test("an unstamped link still reads through the ledger, and the stamp fills it with the note it reaches", async () => {
    const f = await fixture();
    const token = await teamLink(f);
    const share = await shareRow(f, token);
    await f.t.run((ctx) => ctx.db.patch(share!._id, { entryNoteId: undefined }));
    await move(f, ENTRY, "1-projects/transition/summary.md");

    expect((await read(f, f.lk, token)).path).toBe(fileName("1-projects/transition/summary.md"));

    await f.t.action(internal.functions.shares.liveEntry, {});
    expect((await shareRow(f, token))?.entryNoteId).toBe(await noteIdAt(f, "1-projects/transition/summary.md"));

    await wipeLedger(f);
    expect((await read(f, f.lk, token)).path).toBe(fileName("1-projects/transition/summary.md"));
  });

  test("a revoked link is left alone", async () => {
    const f = await fixture();
    const token = await teamLink(f);
    const share = await shareRow(f, token);
    await f.t.run((ctx) => ctx.db.patch(share!._id, { entryNoteId: undefined, status: "revoked" }));
    await f.t.action(internal.functions.shares.liveEntry, {});
    expect((await shareRow(f, token))?.entryNoteId).toBeUndefined();
  });

  /** ENTRY's note moves away, another is written there, and the link is made for the new one. */
  async function linkOnReplacement(f: Fixture): Promise<{ token: string; old: string }> {
    await move(f, ENTRY, "1-projects/transition/summary.md");
    await asUser(f.t, f.owner).action(api.functions.files.writeNote, { workspaceId: f.workspaceId, path: ENTRY, text: `# The new overview\n\n${IMPOSTOR_MARKER}\n` });
    // The move is older than the link, by more than the clock's own tick.
    await f.t.run(async (ctx) => {
      for (const row of await ctx.db.query("forwardingEntries").collect()) await ctx.db.patch(row._id, { at: row.at - 1_000 });
    });
    return { token: await teamLink(f, ENTRY), old: (await noteIdAt(f, "1-projects/transition/summary.md"))! };
  }

  test("before its stamp lands, a link reads the note now at its path and not one that had left it", async () => {
    const f = await fixture();
    const { token } = await linkOnReplacement(f);
    const share = await shareRow(f, token);
    await f.t.run((ctx) => ctx.db.patch(share!._id, { entryNoteId: undefined }));
    expect((await read(f, f.lk, token)).text).toContain(IMPOSTOR_MARKER);
  });

  test("the repair asks the object again for a recent link, and keeps the id where it was right", async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 31, 12), toFake: ["Date"] });
    try {
      const f = await fixture();
      const { token, old } = await linkOnReplacement(f);
      // Right, though its note was renamed since and another was written at its path and renamed in turn.
      const right = await teamLink(f, LINKED);
      const rightId = (await shareRow(f, right))?.entryNoteId;
      const share = await shareRow(f, token);
      await f.t.run((ctx) => ctx.db.patch(share!._id, { entryNoteId: old }));
      await move(f, LINKED, "1-projects/transition/plan.md");
      await asUser(f.t, f.owner).action(api.functions.files.writeNote, { workspaceId: f.workspaceId, path: LINKED, text: "# Another proposal\n" });
      await move(f, LINKED, "1-projects/transition/other.md");

      // A trashed note's link keeps its id, so a note written there later is not served through it.
      const trashed = await teamLink(f, "1-projects/transition/home.md");
      const trashedId = (await shareRow(f, trashed))?.entryNoteId;
      await objectTrashed(f.t, f.workspaceId, f.owner, "1-projects/transition/home.md");

      await f.t.action(internal.functions.shares.liveEntry, { repair: true });
      expect((await shareRow(f, trashed))?.entryNoteId).toBe(trashedId);
      expect((await shareRow(f, token))?.entryNoteId).toBe(await noteIdAt(f, ENTRY));
      expect((await shareRow(f, right))?.entryNoteId).toBe(rightId);
      expect((await read(f, f.lk, token)).text).toContain(IMPOSTOR_MARKER);
    } finally {
      vi.useRealTimers();
    }
  });
});
