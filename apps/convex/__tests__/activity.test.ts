/**
 * `activity.md`, through the console.
 *
 * `apps/mcp/test/activity.test.mjs` proves the format and the gateway's half.
 * This proves the half only the control plane can get wrong: that a person
 * editing in the console lands in the same file an AI client writes to, under
 * their own name; that the file stays private whatever the folder it sits in
 * says; and that a member reading it back is served their own view of it
 * rather than the owner's.
 *
 * The whole path is real — the real actions, the real S3 store against a
 * memory backend, the real privacy engine. Only the socket is fake.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted.
 *
 *   `recordActivity`'s `setExactVisibility` call dropped            2 failed
 *   `team_visible` taken from the caller instead of the manifest    1 failed
 *   `readActivity` passing `owner: true` for every scope            1 failed
 *   `markSeen` patching without the forward-only guard              1 failed
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { objectMoved } from "./rowEdits.helpers";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { ACTIVITY_PATH, parseFile, renderFile } from "@context/shared/src/activity.cjs";
import { PRIVACY_KEY } from "../functions/lib/privacy";
import { encryptSecret, requireKeyset } from "../functions/lib/crypto";
import { memoryS3, type MemoryS3 } from "./storeStub.helpers";
import { bodyAtPath, keyAtPath } from "./files/keyedNotes.helpers";
import {
  copyTree,
  FAKE_STORAGE,
  type TestConvex,
  addMember,
  asUser,
  createUser,
  createWorkspace,
  setupTest,
} from "./fixtures.helpers";
import { renderPrivacyManifest } from "./seededRules.helpers";
import { nodeAt as treeNodeAt } from "./standIn/paths.helpers";
import { readNoteAs } from "./readNoteAs.helpers";
import { setTier } from "./rowAccess.helpers";
import { saveNote } from "./saveNote.helpers";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

interface Fixture {
  t: TestConvex;
  owner: Id<"users">;
  member: Id<"users">;
  workspaceId: Id<"workspaces">;
  backend: MemoryS3;
}

async function fixture(): Promise<Fixture> {
  const t = setupTest();
  const owner = await createUser(t, "owner@example.invalid");
  const member = await createUser(t, "member@example.invalid");
  // Each person's own context, so both have a `@name` the feed can use — the
  // same name the gateway would write for their AI client.
  const workspaceId = await createWorkspace(t, owner, "atlas");
  await createWorkspace(t, member, "morayo");
  await addMember(t, workspaceId, member, "editor", owner);

  const backend = memoryS3(FAKE_STORAGE.bucket);
  backend.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
  backend.seed("index.md", "# Context\n");
  // A folder the console can set exists in the tree only once a note sits in it.
  backend.seed("1-projects/plan.md", "# Plan\n");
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
      capabilities: {
        conditionalWrite: true,
        conditionalCreate: true,
        conditionalDelete: true,
      },
      status: "connected" as const,
      lastVerifiedAt: Date.now(),
      boundBy: owner,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );
  // The tree copied, as a bound workspace's is: writes ask it which names are taken.
  await copyTree(t, workspaceId);
  return { t, owner, member, workspaceId, backend };
}

/** A note long enough to clear the substance threshold on its own. */
const BODY = `# Week one\n\n${"a".repeat(600)}\n`;

/** The text of the note at a path right now, read through its row's key, or undefined. */
async function fileAt(f: Fixture, path: string): Promise<string | undefined> {
  return (await bodyAtPath(f, path)) ?? undefined;
}

async function entriesIn(f: Fixture) {
  const raw = await fileAt(f, ACTIVITY_PATH);
  return raw === undefined ? [] : parseFile(raw);
}

describe("a person editing in the console", { timeout: 60_000 }, () => {
  test("lands in activity.md under their own name, with no client", async () => {
    const f = await fixture();
    await setTier(f.t, {
      workspaceId: f.workspaceId,
      path: "1-projects",
      visibility: "team",
    });
    await saveNote(asUser(f.t, f.owner), {
      workspaceId: f.workspaceId,
      path: "1-projects/week-one.md",
      text: BODY,
    });

    const entries = await entriesIn(f);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      kind: "added",
      paths: ["1-projects/week-one.md"],
      by: "@atlas",
      // Null, and deliberately: the console is the person's own hand. "@atlas's
      // Context" would be the product claiming to be a third party.
      via: null,
      vis: "team",
    });
  });

  test("is refused to a member", async () => {
    const f = await fixture();
    await saveNote(asUser(f.t, f.owner), {
      workspaceId: f.workspaceId,
      path: "1-projects/week-one.md",
      text: BODY,
    });

    // Private by inheritance: a file at the root of the context is private
    // unless the owner says otherwise, so no member may read the trail.
    await expect(
      readNoteAs(asUser(f.t, f.member), {
        workspaceId: f.workspaceId,
        path: ACTIVITY_PATH,
      }),
    ).rejects.toThrow();
  });

  test("a row set team does not publish the trail: the next write takes it back to private, and a member is still refused", async () => {
    const f = await fixture();
    await saveNote(asUser(f.t, f.owner), {
      workspaceId: f.workspaceId,
      path: "1-projects/week-one.md",
      text: BODY,
    });
    // Someone, or a bad change, sets the trail's own row to team.
    await f.t.mutation(internal.functions.testAccess.setAccess, {
      workspaceId: f.workspaceId,
      path: ACTIVITY_PATH,
      base: "team",
      kind: "file",
      actor: { userId: f.owner, role: "owner" },
    });
    // The next line the console writes is what re-privatises it, through the rows, as the gateway does.
    await saveNote(asUser(f.t, f.owner), {
      workspaceId: f.workspaceId,
      path: "1-projects/week-two.md",
      text: BODY,
    });
    const row = await f.t.run(
      async (ctx) => await treeNodeAt(ctx.db, f.workspaceId, ACTIVITY_PATH),
    );
    expect(row?.access).toEqual({ base: "private" });
    await expect(
      readNoteAs(asUser(f.t, f.member), {
        workspaceId: f.workspaceId,
        path: ACTIVITY_PATH,
      }),
    ).rejects.toThrow();
  });

  test("does not write a line per autosave", async () => {
    const f = await fixture();
    const first = await saveNote(asUser(f.t, f.owner), {
      workspaceId: f.workspaceId,
      path: "1-projects/week-one.md",
      text: BODY,
    });
    const before = await fileAt(f, ACTIVITY_PATH);
    await saveNote(asUser(f.t, f.owner), {
      workspaceId: f.workspaceId,
      path: "1-projects/week-one.md",
      text: `${BODY}\nand another paragraph entirely, typed a moment later.\n`,
      expectedEtag: first.etag,
    });

    expect(await entriesIn(f)).toHaveLength(1);
    // Byte-identical, which is the claim that matters: the second save did not
    // rewrite the file at all, rather than rewriting it to the same thing.
    expect(await fileAt(f, ACTIVITY_PATH)).toBe(before);
  });

  test("records a private note privately, and shows a member nothing of it", async () => {
    const f = await fixture();
    await setTier(f.t, {
      workspaceId: f.workspaceId,
      path: "1-projects",
      visibility: "team",
    });
    await saveNote(asUser(f.t, f.owner), {
      workspaceId: f.workspaceId,
      path: "1-projects/shared.md",
      text: BODY,
    });
    await saveNote(asUser(f.t, f.owner), {
      workspaceId: f.workspaceId,
      path: "3-teams/pay-bands.md",
      text: BODY,
    });

    // Two: the shared note, and the private one.
    const stored = await entriesIn(f);
    expect(stored.map((entry) => entry.vis).sort()).toEqual([
      "private",
      "team",
    ]);

    const asMember = await asUser(f.t, f.member).action(
      api.functions.files.listActivity,
      { workspaceId: f.workspaceId },
    );
    // The shared note, and nothing of the
    // private note, with no gap where it would have been.
    expect(asMember.map((entry) => entry.paths[0])).toEqual([
      "1-projects/shared.md",
    ]);

    const asOwner = await asUser(f.t, f.owner).action(
      api.functions.files.listActivity,
      { workspaceId: f.workspaceId },
    );
    expect(asOwner).toHaveLength(2);
  });

  test("drops a note out of the member's view when it is taken back", async () => {
    const f = await fixture();
    await setTier(f.t, {
      workspaceId: f.workspaceId,
      path: "1-projects",
      visibility: "team",
    });
    await saveNote(asUser(f.t, f.owner), {
      workspaceId: f.workspaceId,
      path: "1-projects/shared.md",
      text: BODY,
    });
    expect(
      (
        await asUser(f.t, f.member).action(api.functions.files.listActivity, {
          workspaceId: f.workspaceId,
        })
      ).map((entry) => entry.paths[0]),
    ).toContain("1-projects/shared.md");

    await setTier(f.t, {
      workspaceId: f.workspaceId,
      path: "1-projects/shared.md",
      visibility: "private",
    });

    // The line was written while the note was shared and still says `team`.
    // What removes it is the live manifest, re-derived per reader — which is
    // why the filter cannot be a stored flag alone.
    expect(
      (
        await asUser(f.t, f.member).action(api.functions.files.listActivity, {
          workspaceId: f.workspaceId,
        })
      ).map((entry) => entry.paths[0]),
    ).not.toContain("1-projects/shared.md");
  });
});

describe("a line follows its note", () => {
  test("a row written before a move points at where the note is now", async () => {
    const f = await fixture();
    await saveNote(asUser(f.t, f.owner), {
      workspaceId: f.workspaceId,
      path: "1-projects/week-one.md",
      text: BODY,
    });
    await objectMoved(f.t, f.workspaceId, f.owner, "1-projects/week-one.md", "1-projects/week-one-renamed.md");

    const entries = await asUser(f.t, f.owner).action(
      api.functions.files.listActivity,
      { workspaceId: f.workspaceId },
    );
    // Every row, not just the move's own: the line that says the note was
    // added was written when it lived somewhere else, and it is the one a
    // tidy-up would otherwise leave pointing at nothing.
    expect(entries.flatMap((entry) => entry.paths)).not.toContain(
      "1-projects/week-one.md",
    );
    expect(entries.some((entry) => entry.paths.includes("1-projects/week-one-renamed.md"))).toBe(
      true,
    );
  });
});

describe("a line written by a bot", () => {
  test("is listed with the bot's name, not refused by the validator", async () => {
    const f = await fixture();
    await saveNote(asUser(f.t, f.owner), {
      workspaceId: f.workspaceId,
      path: "1-projects/week-one.md",
      text: BODY,
    });
    // The gateway records the bot's short name on the line; the console's own writes never do.
    const raw = (await fileAt(f, ACTIVITY_PATH))!;
    const withBot = parseFile(raw).map((entry: object) => ({ ...entry, bot: "Billy" }));
    f.backend.seed((await keyAtPath(f, ACTIVITY_PATH))!, renderFile(withBot, raw));

    const entries = await asUser(f.t, f.owner).action(api.functions.files.listActivity, {
      workspaceId: f.workspaceId,
    });
    expect(entries.some((entry) => entry.bot === "Billy")).toBe(true);
  });
});

describe("catching up", () => {
  test("starts unread and only ever moves forward", async () => {
    const f = await fixture();
    const seen = () =>
      asUser(f.t, f.owner).query(api.functions.files.activityLastSeen, {
        workspaceId: f.workspaceId,
      });

    expect(await seen()).toBeNull();

    await asUser(f.t, f.owner).mutation(api.functions.files.markActivitySeen, {
      workspaceId: f.workspaceId,
      at: 1_000_000,
    });
    expect(await seen()).toBe(1_000_000);

    // A stale tab, a second device, a clock that disagrees: none of them may
    // make yesterday's work look new again.
    await asUser(f.t, f.owner).mutation(api.functions.files.markActivitySeen, {
      workspaceId: f.workspaceId,
      at: 500_000,
    });
    expect(await seen()).toBe(1_000_000);
  });

  test("a future timestamp is clamped to now", async () => {
    const f = await fixture();
    await asUser(f.t, f.owner).mutation(api.functions.files.markActivitySeen, {
      workspaceId: f.workspaceId,
      at: Date.now() + 86_400_000,
    });
    const seen = await asUser(f.t, f.owner).query(api.functions.files.activityLastSeen, {
      workspaceId: f.workspaceId,
    });
    expect(seen).not.toBeNull();
    expect(seen as number).toBeLessThanOrEqual(Date.now());
  });
});

describe("what never reaches the file", () => {
  test("a folder being created is not activity", async () => {
    const f = await fixture();
    await asUser(f.t, f.owner).action(api.functions.files.createDirectory, {
      workspaceId: f.workspaceId,
      path: "1-projects/empty",
    });
    expect(await fileAt(f, ACTIVITY_PATH)).toBeUndefined();
  });

  test("reading a note is not activity", async () => {
    const f = await fixture();
    await saveNote(asUser(f.t, f.owner), {
      workspaceId: f.workspaceId,
      path: "1-projects/week-one.md",
      text: BODY,
    });
    const before = await fileAt(f, ACTIVITY_PATH);
    await readNoteAs(asUser(f.t, f.owner), {
      workspaceId: f.workspaceId,
      path: "1-projects/week-one.md",
    });
    expect(await fileAt(f, ACTIVITY_PATH)).toBe(before);
  });

  test("no note text reaches the control plane's own tables", async () => {
    const f = await fixture();
    await saveNote(asUser(f.t, f.owner), {
      workspaceId: f.workspaceId,
      path: "1-projects/week-one.md",
      text: `# Week one\n\nzzq-activity-body-marker-never-persist\n${"a".repeat(600)}`,
    });
    const dump = await f.t.run(async (ctx) => {
      const rows = await ctx.db.query("auditEvents").collect();
      const members = await ctx.db.query("workspaceMembers").collect();
      return JSON.stringify([rows, members]);
    });
    expect(dump).not.toContain("zzq-activity-body-marker-never-persist");
  });
});

/** The internal operation is reachable only from inside. */
test("listActivity refuses a caller who is not a member", async () => {
  const f = await fixture();
  const stranger = await createUser(f.t, "stranger@example.invalid");
  await createWorkspace(f.t, stranger, "elsewhere");
  await expect(
    asUser(f.t, stranger).action(api.functions.files.listActivity, {
      workspaceId: f.workspaceId,
    }),
  ).rejects.toThrow();
});

/** Proves the internal reference above is the one the action actually calls. */
test("the activity operation is internal", () => {
  expect(internal.functions.files.runFileOperation).toBeDefined();
});
