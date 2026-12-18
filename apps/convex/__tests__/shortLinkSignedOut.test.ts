/**
 * SHORT LINKS, SIGNED OUT — what a stranger can learn from a guessable slug.
 *
 * Kept out of `shortLink.test.ts`, which sits at the architecture line limit.
 * The fixture below is that file's, trimmed to what these tests use.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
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

afterEach(() => {
  vi.unstubAllGlobals();
});

// The first test pays the suite's cold start (module graph, keyset) on a loaded CI shard.
vi.setConfig({ testTimeout: 60_000 });

const ENTRY = "1-projects/intake/overview.md";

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

  const workspaceId = await createWorkspace(t, owner, "nora");
  await t.run(async (ctx) => {
    await ctx.db.insert("workspaceMembers", {
      workspaceId,
      userId: member,
      role: "member" as const,
      joinedAt: Date.now(),
    });
  });

  const backend = memoryS3(FAKE_STORAGE.bucket);
  backend.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
  backend.seed("index.md", "# Context\n");
  backend.seed(ENTRY, "# New project intake\n\nWhat I need before a first call.\n");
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
  await asUser(t, owner).action(api.functions.files.setDirectoryVisibility, {
    workspaceId,
    path: "1-projects",
    visibility: "team",
  });

  // The mint asks the tree whether its readers would see the note.
  return { t, owner, member, workspaceId, backend };
}

/** Mint an unlisted link over `path` and return its share id and token. */
async function unlisted(
  f: Fixture,
  path: string = ENTRY,
): Promise<{ shareId: Id<"noteShares">; token: string }> {
  const { token } = await asUser(f.t, f.owner).action(
    api.functions.shares.createLinkShare,
    { workspaceId: f.workspaceId, path },
  );
  const rows = await asUser(f.t, f.owner).query(api.functions.shares.listShares, {
    workspaceId: f.workspaceId,
  });
  const row = rows.find((candidate) => candidate.token === token);
  expect(row).toBeDefined();
  return { shareId: row!.shareId, token };
}

/** Claim `slug` for a freshly minted unlisted link over `path`. */
async function shortLink(
  f: Fixture,
  slug: string,
  path: string = ENTRY,
): Promise<{ shareId: Id<"noteShares">; token: string }> {
  const share = await unlisted(f, path);
  await asUser(f.t, f.owner).mutation(api.functions.shares.setShareSlug, {
    shareId: share.shareId,
    slug,
  });
  return share;
}

/** Open a short link with no session at all, which is the whole point. */
function openAnonymously(f: Fixture, slug: string, path?: string) {
  return f.t.action(api.functions.shares.readShortLink, {
    handle: "nora",
    slug,
    ...(path === undefined ? {} : { path }),
  });
}


/* --------------------- what a signed-out reader can learn -------------------- */

/*
  A slug can be guessed where a token cannot, so a signed-out reader must not be
  able to tell one slug from another by the refusal. Every anonymous refusal is
  the token path's one `NOT_AUTHENTICATED` (`anonymousSafe`), so a real
  recipient still gets the sign-in prompt and a stranger learns nothing about
  which slugs exist or who they are addressed to. A signed-in non-recipient has
  a name, so they keep `SHARE_UNAVAILABLE` for every case alike. Option (c) of
  the privacy call in mail thread t_py6e (2026-12-13); the credit is in readPath.ts.
  Revert the `anonymousSafe` in `readShortLinkHandler` and the unclaimed,
  released, revoked and expired cases below answer `SHARE_UNAVAILABLE` while the
  named-recipient case answers `NOT_AUTHENTICATED`, which is the leak.
*/
describe("a signed-out reader learns nothing from a slug", () => {
  /** Mint a share addressed to a named person and claim `slug` for it. */
  async function namedShortLink(f: Fixture, slug: string): Promise<string> {
    const created = await asUser(f.t, f.owner).mutation(api.functions.shares.createShare, {
      workspaceId: f.workspaceId,
      path: ENTRY,
      recipient: "@dan",
    });
    const rows = await asUser(f.t, f.owner).query(api.functions.shares.listShares, {
      workspaceId: f.workspaceId,
    });
    const row = rows.find((candidate) => candidate.token === created.token);
    expect(row).toBeDefined();
    await asUser(f.t, f.owner).mutation(api.functions.shares.setShareSlug, {
      shareId: row!.shareId,
      slug,
    });
    return created.token;
  }

  function openAsMember(f: Fixture, slug: string, path?: string) {
    return asUser(f.t, f.member).action(api.functions.shares.readShortLink, {
      handle: "nora",
      slug,
      ...(path === undefined ? {} : { path }),
    });
  }

  test("every signed-out refusal is the sign-in prompt, and all are one answer", async () => {
    const f = await fixture();
    const token = await namedShortLink(f, "named");
    const released = await shortLink(f, "released");
    const revoked = await shortLink(f, "revoked");
    const expired = await shortLink(f, "expired");

    await asUser(f.t, f.owner).mutation(api.functions.shares.setShareSlug, {
      shareId: released.shareId,
      slug: null,
    });
    await asUser(f.t, f.owner).mutation(api.functions.shares.revokeShare, {
      shareId: revoked.shareId,
    });
    await f.t.run(async (ctx) => {
      await ctx.db.patch(expired.shareId, { expiresAt: Date.now() - 1_000 });
    });

    // The token path's answer for the same named share: the rule being matched.
    const byToken = await captureError(() =>
      f.t.action(api.functions.shares.readSharedNote, { token }),
    );
    expect(errorCode(byToken)).toBe("NOT_AUTHENTICATED");

    const cases: Array<[string, () => Promise<unknown>]> = [
      ["unclaimed", () => openAnonymously(f, "nothing-here")],
      ["unclaimed with a path", () => openAnonymously(f, "nothing-here", ENTRY)],
      ["unknown handle", () =>
        f.t.action(api.functions.shares.readShortLink, { handle: "nobody", slug: "named" })],
      ["released", () => openAnonymously(f, "released")],
      ["revoked anyone-link", () => openAnonymously(f, "revoked")],
      ["expired", () => openAnonymously(f, "expired")],
      ["expired with a path", () => openAnonymously(f, "expired", ENTRY)],
      ["named recipient", () => openAnonymously(f, "named")],
      ["named recipient with a path", () => openAnonymously(f, "named", ENTRY)],
    ];
    for (const [name, attempt] of cases) {
      const failure = await captureError(attempt);
      expect(errorCode(failure), name).toBe("NOT_AUTHENTICATED");
      expect(JSON.stringify(failure), name).toBe(JSON.stringify(byToken));
      expect(JSON.stringify(failure), name).not.toContain("New project intake");
    }
  });

  test("a signed-in non-recipient still gets SHARE_UNAVAILABLE, alike for every case", async () => {
    const f = await fixture();
    await namedShortLink(f, "named");
    const revoked = await shortLink(f, "revoked");
    await asUser(f.t, f.owner).mutation(api.functions.shares.revokeShare, {
      shareId: revoked.shareId,
    });

    const unclaimed = await captureError(() => openAsMember(f, "nothing-here"));
    expect(errorCode(unclaimed)).toBe("SHARE_UNAVAILABLE");
    for (const [name, attempt] of [
      ["named recipient", () => openAsMember(f, "named")],
      ["named recipient with a path", () => openAsMember(f, "named", ENTRY)],
      ["revoked anyone-link", () => openAsMember(f, "revoked")],
    ] as const) {
      const failure = await captureError(attempt);
      expect(errorCode(failure), name).toBe("SHARE_UNAVAILABLE");
      expect(JSON.stringify(failure), name).toBe(JSON.stringify(unclaimed));
    }
  });
});
