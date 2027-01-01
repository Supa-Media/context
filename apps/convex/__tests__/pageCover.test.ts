/**
 * A linked page's card is its cover (owner, 2026-10-27: "Team links too").
 *
 * A `.page.md` note that the owner linked for the team or for anyone unfurls
 * with the cover Tex drew of it; a link for named people, a folder, a note
 * that is not a page, a revoked link and one whose title is off keep what
 * they had. The gateway's report is checked before a byte is written.
 *
 * Sabotage record (applied, suite run, named test observed failing, reverted):
 *  1. `isCoverable` allowing every recipient → "a link for named people keeps the title card".
 *  2. `cardLocation` checking the cover before `titleInPreview` → "turning the title off takes the cover off too".
 *  3. `isCoverable` without the `.page.md` check → "a note that is not a page never has a cover".
 *  4. `coverBytes` without the PNG check → "the gateway's report must be a PNG, and not a big one".
 *  5. `coverVersion` without the `-w` for a `card-` leaf → "a wide card is named for its shape, and its version says so".
 *  6. `stampFor` not asking for the cover → "a page linked after its cover was drawn unfurls with it".
 *  7. `cardBytes` not asking where the page is → "the cover of a page … is not served".
 *  8. `writableWorkspace` without its `context:write` check → "the gateway's report is kept …".
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { coverVersion } from "../functions/lib/shares/pageCover";
import { titleFromPath } from "../functions/lib/shareTitle";
import { coverBytes, MAX_COVER_BYTES } from "../functions/lib/gatewayRoutes/pageCover";
import { coverLeaf, isWide, newestCoverLeaf } from "../functions/lib/shares/coverPicture";
import { hashToken } from "../functions/lib/crypto";
import { createUser, createWorkspace, FAKE_STORAGE, asUser, gatewayPost, seedGrant, seedStorageBinding, setupTest, type TestConvex } from "./fixtures.helpers";
import { objectMoved, objectTrashed } from "./rowEdits.helpers";
import { setTier } from "./rowAccess.helpers";
import { memoryS3 } from "./storeStub.helpers";
import { scenario, teamLink } from "./teamShare/fixtures.helpers";
import { saveNote } from "./saveNote.helpers";

const PAGE = "1-projects/trip/plan.page.md";
const NOTE_ID = "note-page-0001";
const LEAF = "cover-0123456789abcdef-89abcdef.png";

async function pageRow(t: TestConvex, workspaceId: Id<"workspaces">, path = PAGE, extra: Record<string, unknown> = {}) {
  await t.run(async (ctx) => {
    await ctx.db.insert("nodes", {
      workspaceId,
      kind: "file",
      observedAt: 1,
      path,
      name: path.split("/").pop()!,
      noteId: NOTE_ID,
      ...extra,
    });
  });
}

async function record(t: TestConvex, workspaceId: Id<"workspaces">, leaf = LEAF) {
  await t.mutation(internal.functions.pageCovers.recordCover, { workspaceId, noteId: NOTE_ID, leaf });
}

const shareRow = (t: TestConvex, token: string) => t.run(async (ctx) => await ctx.db.query("noteShares").withIndex("by_token", (q) => q.eq("token", token)).unique());

/** A link's note id lands in a job just after it is made. */
async function linked(t: TestConvex, made: Promise<{ token: string }>, noteId = NOTE_ID): Promise<{ token: string }> {
  const { token } = await made;
  await vi.waitFor(async () => expect((await shareRow(t, token))?.entryNoteId).toBe(noteId));
  return { token };
}

const preview = (t: TestConvex, path = PAGE) => t.query(api.functions.shares.previewForNote, { slug: "owner-workspace", path });
const location = (t: TestConvex, token: string) => t.query(internal.functions.shareCard.cardLocation, { token });

describe("a linked page's card", () => {
  test("a team-linked page unfurls with its cover", async () => {
    const t = setupTest();
    const { ownerId, workspaceId } = await scenario(t);
    await pageRow(t, workspaceId);
    const { token } = await linked(t, teamLink(t, ownerId, workspaceId, PAGE));
    expect(await preview(t)).not.toHaveProperty("cover");

    await record(t, workspaceId);
    expect(await preview(t)).toMatchObject({ title: "Plan", cardToken: token, cover: coverVersion(LEAF) });
    expect(await location(t, token)).toEqual({ workspaceId, leaf: LEAF, page: NOTE_ID });
    expect(await t.query(api.functions.shares.previewTitleForToken, { token })).toMatchObject({ cover: coverVersion(LEAF) });
  });

  test("a page is titled without its .page", () => {
    expect(titleFromPath("1-projects/trip/dinner-plan.page.md")).toBe("Dinner plan");
    expect(titleFromPath("1-projects/trip/dinner-plan.md")).toBe("Dinner plan");
  });

  test("a new cover is a new card address", () => {
    expect(coverVersion(LEAF)).toMatch(/^[0-9a-f]{8}$/);
    expect(coverVersion(LEAF)).not.toBe(coverVersion(LEAF.replace("89abcdef.png", "00000000.png")));
  });

  test("a link for named people keeps the title card", async () => {
    const t = setupTest();
    const { ownerId, workspaceId } = await scenario(t);
    await pageRow(t, workspaceId);
    const { token } = await linked(t, asUser(t, ownerId).mutation(api.functions.shares.createShare, { workspaceId, path: PAGE, recipient: "@elsewhere" }));
    await record(t, workspaceId);
    expect(await t.query(api.functions.shares.previewTitleForToken, { token })).not.toHaveProperty("cover");
    expect(await location(t, token)).toBeNull();
  });

  test("turning the title off takes the cover off too", async () => {
    const t = setupTest();
    const { ownerId, workspaceId } = await scenario(t);
    await pageRow(t, workspaceId);
    const { token } = await linked(t, teamLink(t, ownerId, workspaceId, PAGE));
    await record(t, workspaceId);
    expect(await location(t, token)).not.toBeNull();
    await t.run(async (ctx) => {
      const share = await ctx.db.query("noteShares").withIndex("by_token", (q) => q.eq("token", token)).unique();
      await ctx.db.patch(share!._id, { titleInPreview: false });
    });
    expect(await preview(t)).toEqual({ title: null, cardToken: null, children: [] });
    expect(await location(t, token)).toBeNull();
  });

  test("revoking takes it back, the same answer as never linked", async () => {
    const t = setupTest();
    const { ownerId, workspaceId } = await scenario(t);
    await pageRow(t, workspaceId);
    const { token } = await linked(t, teamLink(t, ownerId, workspaceId, PAGE));
    await record(t, workspaceId);
    expect(await location(t, token)).not.toBeNull();
    const [listed] = await asUser(t, ownerId).query(api.functions.shares.listShares, { workspaceId });
    await asUser(t, ownerId).mutation(api.functions.shares.revokeShare, { shareId: listed.shareId });
    expect(await preview(t)).toEqual({ title: null, cardToken: null, children: [] });
    expect(await location(t, token)).toBeNull();
  });

  test("a note that is not a page never has a cover", async () => {
    const t = setupTest();
    const { ownerId, workspaceId } = await scenario(t);
    const NOTE = "1-projects/trip/plan.md";
    await pageRow(t, workspaceId, NOTE, { pageCover: LEAF });
    const { token } = await linked(t, teamLink(t, ownerId, workspaceId, NOTE));
    await record(t, workspaceId);
    expect(await preview(t, NOTE)).not.toHaveProperty("cover");
    expect(await location(t, token)).toBeNull();
  });

  test("a cover Convex's tree copy kept is the link's, when it is made and by the repair", async () => {
    const t = setupTest();
    const { ownerId, workspaceId } = await scenario(t);
    await pageRow(t, workspaceId, PAGE, { pageCover: LEAF });
    const { token } = await linked(t, teamLink(t, ownerId, workspaceId, PAGE));
    await vi.waitFor(async () => expect((await shareRow(t, token))?.pageCover).toBe(LEAF));
    await t.run(async (ctx) => ctx.db.patch((await ctx.db.query("noteShares").first())!._id, { pageCover: undefined }));
    await t.action(internal.functions.shares.liveEntry, { repair: true });
    expect((await shareRow(t, token))?.pageCover).toBe(LEAF);
  });
});

describe("the picture", () => {
  afterEach(() => vi.unstubAllGlobals());
  const PICTURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(40).fill(7)]);

  /** A workspace with a bucket, its page, and the page's cover kept the way the gateway's report keeps it. */
  async function drawn() {
    const t = setupTest();
    const { ownerId, workspaceId } = await scenario(t);
    vi.stubGlobal("fetch", memoryS3(FAKE_STORAGE.bucket).fetchImpl);
    await seedStorageBinding(t, { workspaceId, boundBy: ownerId, status: "connected" });
    await saveNote(asUser(t, ownerId), { workspaceId, path: PAGE, text: "# Plan\n" });
    await setTier(t, { workspaceId, path: "1-projects", visibility: "team" });
    const noteId = await t.run(async (ctx) => (await ctx.db.query("nodes").collect()).find((row) => row.path === PAGE && row.goneAt === undefined)!.noteId!);
    for (const leaf of [await coverLeaf(workspaceId, noteId, PICTURE), await newestCoverLeaf(workspaceId, noteId)]) {
      await t.action(internal.functions.files.runFileOperation, { workspaceId, scope: "team", operation: { kind: "writeImage", leaf, bytes: PICTURE.buffer.slice(0) as ArrayBuffer, contentType: "image/png" } });
    }
    return { t, ownerId, workspaceId, noteId };
  }

  test("a page linked after its cover was drawn unfurls with it", async () => {
    const { t, ownerId, workspaceId, noteId } = await drawn();
    const { token } = await linked(t, teamLink(t, ownerId, workspaceId, PAGE), noteId);
    await vi.waitFor(async () => expect((await shareRow(t, token))?.pageCover).toBe(await coverLeaf(workspaceId, noteId, PICTURE)));
    expect(new Uint8Array((await t.action(internal.functions.shareCard.cardBytesForToken, { token }))!)).toEqual(PICTURE);
  });

  test("the gateway's report is kept for the page's links, and its bytes where a later link looks", async () => {
    const t = setupTest();
    const { ownerId, memberId, workspaceId } = await scenario(t);
    vi.stubGlobal("fetch", memoryS3(FAKE_STORAGE.bucket).fetchImpl);
    await seedStorageBinding(t, { workspaceId, boundBy: ownerId, status: "connected" });
    await pageRow(t, workspaceId);
    const { token } = await linked(t, teamLink(t, ownerId, workspaceId, PAGE));
    const report = async (who: Id<"users">, path: string, { on = workspaceId, scopes = ["context:read", "context:write"] }: { on?: Id<"workspaces">; scopes?: string[] } = {}) => {
      const accessToken = `token-${who}-${on}-${scopes.length}-`;
      const grantId = await seedGrant(t, on, who, `client-${accessToken}-${path}`, `refresh-${accessToken}-${path}`, Date.now() + 60_000);
      await t.run(async (ctx) => {
        await ctx.db.insert("oauthClients", { clientId: `client-${accessToken}-${path}`, clientName: "Client", redirectUris: [], hashedClientSecret: null, tokenEndpointAuthMethod: "none", grantTypes: [], responseTypes: [], createdAt: Date.now() });
        await ctx.db.patch(grantId, { scopes, hashedAccessToken: await hashToken(accessToken + path) });
      });
      return await (await gatewayPost(t, "/gateway/page-cover", { accessToken: accessToken + path, expectedWorkspaceId: workspaceId, path, png: btoa(String.fromCharCode(...PICTURE)) })).json();
    };
    expect(await report(memberId, PAGE)).toEqual({ recorded: false });
    // An owner whose connection may only read, and somebody who owns another workspace alone.
    expect(await report(ownerId, PAGE, { scopes: ["context:read"] })).toEqual({ recorded: false });
    const stranger = await createUser(t, "stranger@example.invalid");
    expect(await report(stranger, PAGE, { on: await createWorkspace(t, stranger, "pagecover-stranger") })).toEqual({ recorded: false });
    expect(await report(ownerId, "1-projects/trip/gone.page.md")).toEqual({ recorded: false });
    expect((await shareRow(t, token))?.pageCover).toBeUndefined();

    expect(await report(ownerId, PAGE)).toEqual({ recorded: true });
    expect((await shareRow(t, token))?.pageCover).toBe(await coverLeaf(workspaceId, NOTE_ID, PICTURE));
    for (const leaf of [await coverLeaf(workspaceId, NOTE_ID, PICTURE), await newestCoverLeaf(workspaceId, NOTE_ID)]) {
      const held = await t.action(internal.functions.files.runFileOperation, { workspaceId, scope: "team", operation: { kind: "readImage", leaf } });
      expect(held.kind === "image" && new Uint8Array(held.bytes)).toEqual(PICTURE);
    }
  });

  test.each(["trashed", "moved into a private folder", "made private where it is"])("the cover of a page %s is not served", async (what) => {
    const { t, ownerId, workspaceId, noteId } = await drawn();
    await setTier(t, { workspaceId, path: "2-areas", visibility: "private" });
    const { token } = await linked(t, teamLink(t, ownerId, workspaceId, PAGE), noteId);
    const card = () => t.action(internal.functions.shareCard.cardBytesForToken, { token });
    await vi.waitFor(async () => expect(await card()).not.toBeNull());
    if (what === "trashed") await objectTrashed(t, workspaceId, ownerId, PAGE);
    else if (what === "made private where it is") await setTier(t, { workspaceId, path: PAGE, visibility: "private" });
    else {
      await objectMoved(t, workspaceId, ownerId, PAGE, "1-projects/trip/renamed.page.md");
      expect(await card()).not.toBeNull();
      await objectMoved(t, workspaceId, ownerId, "1-projects/trip/renamed.page.md", "2-areas/plan.page.md");
    }
    expect(await card()).toBeNull();
  });
});

describe("the gateway's report", () => {
  const png = (size: number) => {
    const bytes = new Uint8Array(size);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    return btoa(String.fromCharCode(...bytes));
  };

  test("the gateway's report must be a PNG, and not a big one", () => {
    expect(coverBytes(png(64))?.length).toBe(64);
    expect(coverBytes(btoa("<svg onload=alert(1)>"))).toBeNull();
    expect(coverBytes("not base64!")).toBeNull();
    expect(coverBytes(undefined)).toBeNull();
    expect(coverBytes("A".repeat(Math.ceil(MAX_COVER_BYTES / 3) * 4 + 4))).toBeNull();
  });

  test("the object's name says nothing about the note, and names the picture", async () => {
    const bytes = coverBytes(png(64))!;
    const leaf = await coverLeaf("workspace-1", "note-page-0001", bytes);
    expect(leaf).toMatch(/^cover-[0-9a-f]{16}-[0-9a-f]{8}\.png$/);
    expect(leaf).not.toContain("note-page");
    expect(await coverLeaf("workspace-1", "note-page-0001", coverBytes(png(65))!)).not.toBe(leaf);
  });

  test("the newest cover's name cannot be worked out from the page's id", async () => {
    const leaf = await newestCoverLeaf("workspace-1", "note-page-0001");
    expect(leaf).toMatch(/^page-[0-9a-f]{32}\.png$/);
    expect(leaf).not.toContain((await hashToken("workspace-1:note-page-0001")).slice(0, 16));
    vi.stubEnv("AUTH_CODE_HASH_KEY", "another-deployment");
    expect(await newestCoverLeaf("workspace-1", "note-page-0001")).not.toBe(leaf);
    vi.unstubAllEnvs();
  });

  test("a wide card is named for its shape, and its version says so", async () => {
    // A PNG header sized 1200 x 630: the card of a page Tex drew a picture for.
    const sized = (width: number, height: number) => {
      const bytes = new Uint8Array(64);
      bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const view = new DataView(bytes.buffer);
      view.setUint32(16, width);
      view.setUint32(20, height);
      return coverBytes(btoa(String.fromCharCode(...bytes)))!;
    };
    expect(isWide(sized(1200, 630))).toBe(true);
    expect(isWide(sized(1080, 1350))).toBe(false);
    const wide = await coverLeaf("workspace-1", "note-page-0001", sized(1200, 630));
    expect(wide).toMatch(/^card-[0-9a-f]{16}-[0-9a-f]{8}\.png$/);
    expect(coverVersion(wide)).toMatch(/^[0-9a-f]{8}-w$/);
    const tall = await coverLeaf("workspace-1", "note-page-0001", sized(1080, 1350));
    expect(tall).toMatch(/^cover-/);
    expect(coverVersion(tall)).toMatch(/^[0-9a-f]{8}$/);
  });
});
