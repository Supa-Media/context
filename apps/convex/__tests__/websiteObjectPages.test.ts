/**
 * A website over a workspace whose notes live in its object. Convex's rows of such a workspace stopped when it moved,
 * so a page made since has no row there: the site must find it, judge it and publish it by the object's word.
 *
 * SABOTAGE (temporary local edits, reverted): answer no rows in `consoleLayer.ts` `rowsInto` → "a page made after"
 * fails; make `publishedNotes` answer an empty list whatever the object says → the served, private and unanswered
 * cases fail; make `siteLens` guess `website` when nobody can say → the "never reading as an empty site" case fails;
 * drop the `canSee` filter in `heldNotes` → the private case fails; drop `markNested` in `rowsMirror.ts` → the closed
 * and moved nested cases fail; drop the filter in `siteLinkCatalog` → the nested share case fails.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { ActionCtx } from "../_generated/server";
import { scanWebsiteRoutes } from "../functions/lib/websites/routes";
import { siteLinkCatalog } from "../functions/lib/websites/linkCatalog";
import { formSiteStartFor, publishedNotes, siteNoteNow, visibleSiteNotes } from "../functions/lib/websites/siteNotes";
import { noteStillPublishes } from "../functions/lib/websites/treeFacts";
import { PUBLICATION_CLEARANCE } from "../functions/lib/websites/publication";
import { readDocument, replaceText } from "@context/collaboration";
import { engineStore } from "../../mcp/src/workspaceStore/collabReplace.js";
import { asUser, captureError, errorCode, gatewayPost } from "./fixtures.helpers";
import { objectHomeWorkspace, holdsAll } from "./objectHomeWorkspace.helpers";

vi.setConfig({ testTimeout: 60_000 });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

type World = Awaited<ReturnType<typeof objectHomeWorkspace>>;
const NEW = "---\ntitle: Briefings\nnav: 2\n---\n\nNew words\n";

/** The convex-test world as an action's `ctx`. */
const ctxOf = (w: World): ActionCtx => {
  type Run = (fn: unknown, args: unknown) => Promise<unknown>;
  const { query, mutation, action } = w.t as unknown as { query: Run; mutation: Run; action: Run };
  return { runQuery: query, runMutation: mutation, runAction: action } as unknown as ActionCtx;
};

async function site() {
  const w = await objectHomeWorkspace();
  await holdsAll(w);
  const held = w.stores.get(`workspace:${w.workspaceId}`)!;
  let at = 0;
  /** A note made after the move: in the object only, as every note since Dec 26 is. */
  const make = async (path: string, text: string) => {
    at += 1;
    const noteId = `01905000-0000-7000-8000-00000000000${at}`;
    const key = `notes/${noteId}.md`;
    const { etag } = (await held.objects.put(key, text)) as { etag: string };
    held.rows.put([{ id: `new-${at}`, noteId, path, kind: "file", at: Date.now(), storageKey: key, etag }] as never);
  };
  let version = 1_000;
  const rules = (notes: { path: string; visibility: string }[] = []) => {
    version += 1;
    held.rows.putRules({ accessVersion: version, folders: [{ prefix: "website", visibility: "team" }], notes } as never, "member");
  };
  held.rows.put([{ id: "site-folder", path: "website", kind: "folder", at: Date.now() }] as never);
  rules();
  return { ...w, ctx: ctxOf(w), make, rules, held };
}

describe("a site over notes that live in the workspace's object", () => {
  test("a page made after the move is scanned, with the pages beside it", async () => {
    const w = await site();
    await w.make("website/index.md", "---\ntitle: Home\n---\n\nHome\n");
    await w.make("website/briefings.md", NEW);
    const scan = await scanWebsiteRoutes(w.ctx, w.workspaceId, PUBLICATION_CLEARANCE, { publication: true });
    expect(scan.statuses.map((status) => status.routePath).sort()).toEqual(["/", "/briefings"]);
  });

  test("its front matter and version are the object's, so it is served", async () => {
    const w = await site();
    await w.make("website/briefings.md", NEW);
    const [row] = (await publishedNotes(w.ctx, w.workspaceId, ["website/briefings.md"]))!;
    expect(row).toMatchObject({ path: "website/briefings.md", at: "website/briefings.md", current: true, sealed: false });
    expect(JSON.parse(row!.props!).properties.title).toBe("Briefings");
    expect(await visibleSiteNotes(w.ctx, w.workspaceId, ["website/briefings.md", "website/none.md"], { scope: "private", names: new Set() })).toEqual(["website/briefings.md"]);
  });

  test("a page made private since leaves the site, whatever Convex's old rules say", async () => {
    const w = await site();
    await w.make("website/briefings.md", NEW);
    w.rules([{ path: "website/briefings.md", visibility: "private" }]);
    expect(await publishedNotes(w.ctx, w.workspaceId, ["website/briefings.md"])).toEqual([]);
    const scan = await scanWebsiteRoutes(w.ctx, w.workspaceId, PUBLICATION_CLEARANCE, { publication: true });
    expect(scan.statuses).toEqual([]);
  });

  test("a site folder moved since is followed, under the names the site uses", async () => {
    const w = await site();
    w.held.rows.put([
      { id: "site-folder", path: "Work/site", kind: "folder", at: Date.now() + 1, role: "website" },
    ] as never);
    w.held.rows.putRules({ accessVersion: 5_000, folders: [{ prefix: "Work/site", visibility: "team" }], notes: [] } as never, "member");
    await w.make("Work/site/briefings.md", NEW);
    expect(await publishedNotes(w.ctx, w.workspaceId, ["website/briefings.md"])).toMatchObject([{ path: "website/briefings.md", at: "Work/site/briefings.md" }]);
    const scan = await scanWebsiteRoutes(w.ctx, w.workspaceId, PUBLICATION_CLEARANCE, { publication: true });
    expect(scan.statuses.map((status) => status.objectKey)).toEqual(["website/briefings.md"]);
  });

  test("a moved site whose folder nobody can name fails the scan, never reading as an empty site", async () => {
    const w = await site();
    w.held.rows.put([{ id: "site-folder", path: "Work/site", kind: "folder", at: Date.now() + 1, role: "website" }] as never);
    w.held.rows.putRules({ accessVersion: 5_000, folders: [{ prefix: "Work/site", visibility: "team" }], notes: [] } as never, "member");
    await w.make("Work/site/briefings.md", NEW);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    let first = true;
    w.onCall(async (op) => {
      if (op !== "ws.facts.rows" || !first) return;
      first = false;
      throw new Error("one failed call");
    });
    await expect(scanWebsiteRoutes(w.ctx, w.workspaceId, PUBLICATION_CLEARANCE, { publication: true })).rejects.toThrow();
  });

  test("an object that does not answer says nothing, and the old rows are never asked", async () => {
    const w = await site();
    await w.make("website/briefings.md", NEW);
    w.fail(["ws.rows.indexKeys"]);
    expect(await publishedNotes(w.ctx, w.workspaceId, ["website/briefings.md"])).toBeNull();
    expect(await visibleSiteNotes(w.ctx, w.workspaceId, ["website/briefings.md"], { scope: "team", names: new Set() })).toBeNull();
    await expect(scanWebsiteRoutes(w.ctx, w.workspaceId, PUBLICATION_CLEARANCE)).rejects.toThrow();
  });

  // The quick answer the router serves a kept page on: a yes must be true, anything else is asked the long way.
  test("a page still publishes only while its live note does", async () => {
    const w = await site();
    const stands = (path = "website/briefings.md") => noteStillPublishes(w.ctx, w.workspaceId, path, 10_000);
    await w.make("website/briefings.md", NEW);
    expect(await stands()).toBe(true);
    expect(await stands("website/none.md")).toBe(false);
    expect(await stands("1-projects/plan.md")).toBe(false);

    w.rules([{ path: "website/briefings.md", visibility: "private" }]);
    expect(await stands()).toBe(false);
    w.rules([{ path: "website/briefings.md", visibility: "group:leads" }]);
    expect(await stands()).toBe(false);
    w.rules();
    expect(await stands()).toBe(true);

    for (const [at, line] of ["draft: true", "audience: members", "audience:"].entries()) {
      await w.make(`website/held-${at}.md`, NEW.replace("nav: 2", line));
      expect(await stands(`website/held-${at}.md`)).toBe(false);
    }
  });

  test("a page's new words are judged, not the ones its facts were first read from", async () => {
    const w = await site();
    await w.make("website/briefings.md", NEW);
    expect(await noteStillPublishes(w.ctx, w.workspaceId, "website/briefings.md", 10_000)).toBe(true);
    const key = "notes/01905000-0000-7000-8000-000000000001.md";
    await w.held.objects.put(key, NEW.replace("nav: 2", "draft: true"));
    expect(await noteStillPublishes(w.ctx, w.workspaceId, "website/briefings.md", 10_000)).toBe(false);
  });

  test("a moved site, a slow object and one that does not answer are no yes", async () => {
    const w = await site();
    await w.make("website/briefings.md", NEW);
    expect(await noteStillPublishes(w.ctx, w.workspaceId, "website/briefings.md", 0)).toBe(false);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    w.onCall(async (op) => {
      if (op === "ws.facts.rows") throw new Error("the object is away");
    });
    expect(await noteStillPublishes(w.ctx, w.workspaceId, "website/briefings.md", 10_000)).toBe(false);
    w.onCall(async () => undefined);
    expect(await noteStillPublishes(w.ctx, w.workspaceId, "website/briefings.md", 10_000)).toBe(true);
    // Convex still says the notes are elsewhere, whatever the object answers.
    const homed = async (home: "dual" | "object") =>
      await w.t.run(async (ctx) => {
        const row = await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", w.workspaceId)).unique();
        await ctx.db.patch(row!._id, { home });
      });
    await homed("dual");
    expect(await noteStillPublishes(w.ctx, w.workspaceId, "website/briefings.md", 10_000)).toBe(false);
    await homed("object");
    // The site moved, and an ordinary folder took its old name: a note there is not the page.
    w.held.rows.put([{ id: "site-folder", path: "Work/site", kind: "folder", at: Date.now() + 1, role: "website" }] as never);
    await w.make("website/briefings.md", NEW);
    expect(await noteStillPublishes(w.ctx, w.workspaceId, "website/briefings.md", 10_000)).toBe(false);
  });

  // The words of a page, in one call: what the ordinary read says at the same clearance, or nothing.
  test("a page's note read in one call is the note the ordinary read gives", async () => {
    const w = await site();
    await w.make("website/briefings.md", NEW);
    const long = async () =>
      (await w.ctx.runAction(internal.functions.files.runFileOperation, {
        workspaceId: w.workspaceId,
        ...PUBLICATION_CLEARANCE,
        operation: { kind: "read", path: "website/briefings.md", forward: "never" },
      })) as { text: string; etag: string; encrypted: boolean };
    const [row] = (await publishedNotes(w.ctx, w.workspaceId, ["website/briefings.md"]))!;
    const now = async (published = row!.etag!) => await siteNoteNow(w.ctx, w.workspaceId, "website/briefings.md", published);
    expect(await now()).toEqual({ kind: "file", text: NEW, etag: row!.etag, encrypted: false });
    // The ordinary read starts the note's editing history: the same words, and still the version Publish recorded.
    const before = await long();
    expect(before.text).toBe(NEW);
    expect(await now()).toMatchObject({ text: NEW, etag: row!.etag });
    expect(await now(before.etag)).toMatchObject({ text: NEW, etag: before.etag });
    expect((await now("another version"))!.etag).not.toBe("another version");

    w.rules([{ path: "website/briefings.md", visibility: "private" }]);
    expect(await now()).toBeNull();
    w.rules();
    expect(await now()).not.toBeNull();
    expect(await siteNoteNow(w.ctx, w.workspaceId, "website/none.md", "x")).toBeNull();
    expect(await siteNoteNow(w.ctx, w.workspaceId, "1-projects/plan.md", "x")).toBeNull();
  });

  test("a page's note is not read in one call past a save cut off halfway, nor once storage is disconnected", async () => {
    const w = await site();
    await w.make("website/briefings.md", NEW);
    const noteId = "01905000-0000-7000-8000-000000000001";
    const key = `notes/${noteId}.md`;
    const now = async () => await siteNoteNow(w.ctx, w.workspaceId, "website/briefings.md", "x");
    // The save reaches the note's history and dies before the note: only the ordinary read may finish it, and back it up.
    const objects = w.held.objects as unknown as { put: (...args: unknown[]) => Promise<unknown>; get: (key: string) => { etag: string } };
    const cut = Object.create(objects, {
      put: { value: async (at: string, ...rest: unknown[]) => (at === key ? Promise.reject(new Error("cut off")) : await objects.put(at, ...rest)) },
    });
    const { store } = engineStore(cut, { path: "website/briefings.md", key, noteId }) as unknown as { store: never };
    const base = await readDocument(store, "website/briefings.md");
    expect(await now()).toMatchObject({ text: NEW });
    await expect(replaceText(store, "website/briefings.md", { text: NEW.replace("nav: 2", "draft: true"), expectedEtag: base.etag })).rejects.toThrow();
    const before = objects.get(key).etag;
    expect(await now()).toBeNull();
    expect(objects.get(key).etag).toBe(before);

    await w.make("website/other.md", NEW);
    const other = async () => await siteNoteNow(w.ctx, w.workspaceId, "website/other.md", "x");
    expect(await other()).not.toBeNull();
    await w.t.run(async (ctx) => {
      const row = await ctx.db.query("storageBindings").withIndex("by_workspace", (q) => q.eq("workspaceId", w.workspaceId)).first();
      await ctx.db.delete(row!._id);
    });
    expect(await other()).toBeNull();
  });

  test("turning a site on for a form counts the notes beside it by the object", async () => {
    const w = await site();
    await w.make("website/sign-up.md", "---\ntitle: Sign up\n---\n");
    expect(await formSiteStartFor(w.ctx, w.workspaceId, "website/sign-up.md")).toEqual({ formFound: true, others: 0 });
    await w.make("website/briefings.md", NEW);
    expect(await formSiteStartFor(w.ctx, w.workspaceId, "website/sign-up.md")).toMatchObject({ formFound: true, others: 1 });
    expect(await formSiteStartFor(w.ctx, w.workspaceId, "website/none.md")).toMatchObject({ formFound: false });
  });
});

describe("a site's folder nested where only the object knows", () => {
  /** The folder doing the website's job is `Work/site`, by the object's row; Convex's own rows never heard of it. */
  const nested = async () => {
    const w = await site();
    w.held.rows.put([
      { id: "site-folder", path: "Old site", kind: "folder", at: Date.now() },
      { id: "nested", path: "Work/site", kind: "folder", role: "website", at: Date.now() },
    ] as never);
    await w.t.run(async (ctx) => await ctx.db.insert("websiteStates", { workspaceId: w.workspaceId, state: "enabled", routeGeneration: 1, routeReconciledGeneration: 1, updatedAt: 1 } as never));
    const unsafe = async () => (await w.t.run(async (ctx) => await ctx.db.query("websiteStates").first()))!.routeUnsafeGeneration !== undefined;
    return { ...w, unsafe };
  };
  /** A page of the site and a note beside it, both the team's, as a link anyone can open needs. */
  const shareable = async (w: Awaited<ReturnType<typeof nested>>) => {
    w.held.rows.putRules({ accessVersion: 9_000, folders: [{ prefix: "Work", visibility: "team" }], notes: [] } as never, "member");
    await w.make("Work/site/about.md", NEW);
    await w.make("Work/plans.md", "# Plans\n");
  };
  const mirror = (w: World, change: object) => gatewayPost(w.t, "/gateway/rows/mirror", { workspaceId: w.workspaceId, changes: [{ seq: 1, op: "access", objectAt: 5, record: change }] });
  const closed = (w: World, path: string) => ({ path, audit: { actorUserId: w.owner, action: "visibility.note", to: "private", visibility: "private", exception: true } });

  test("a page closed there withholds the site's menu; a note elsewhere does not", async () => {
    const w = await nested();
    await mirror(w, closed(w, "Work/plans.md"));
    expect(await w.unsafe()).toBe(false);
    await mirror(w, closed(w, "Work/site/about.md"));
    expect(await w.unsafe()).toBe(true);
  });

  test("a page moved out of it withholds the menu too", async () => {
    const w = await nested();
    await gatewayPost(w.t, "/gateway/rows/mirror", { workspaceId: w.workspaceId, changes: [{ seq: 1, op: "tree", objectAt: 5, record: { trash: false, moves: [{ kind: "file", from: "Work/site/a.md", to: "Work/a.md" }] } }] });
    expect(await w.unsafe()).toBe(true);
  });

  test("the folder itself put in the trash has the site looked at again", async () => {
    const w = await nested();
    w.held.rows.put([{ id: "nested", path: ".trash/site", kind: "folder", at: Date.now() }] as never);
    await gatewayPost(w.t, "/gateway/rows/mirror", { workspaceId: w.workspaceId, changes: [{ seq: 1, op: "tree", objectAt: 5, record: { trash: true, moves: [{ kind: "folder", from: "Work/site", to: ".trash/site" }] } }] });
    expect((await w.t.run(async (ctx) => await ctx.db.query("websiteStates").first()))!.routeGeneration).toBe(2);
  });

  test("an object that doesn't answer costs the page its links to shared notes, and none to its own pages", async () => {
    const w = await nested();
    await w.t.run(async (ctx) => {
      await ctx.db.insert("websiteRouteIndex", { workspaceId: w.workspaceId, objectKey: "website/about.md", routePath: "/about", title: "About", description: null, nav: null, problems: [], status: "live", audience: "public", sourceEtag: "e", updatedAt: 1 } as never);
      await ctx.db.insert("noteShares", { workspaceId: w.workspaceId, entryPath: "Work/plans.md", entryKind: "note", recipientKind: "anyone", recipient: "anyone", titleInPreview: false, token: "t", status: "active", createdBy: w.owner, createdAt: 1 } as never);
    });
    vi.stubGlobal("fetch", async () => new Response("", { status: 503 }));
    const catalog = await siteLinkCatalog(w.ctx, w.workspaceId);
    expect(catalog.entries.map((entry) => entry.objectKey)).toEqual(["website/about.md"]);
    expect(catalog.incomplete).toBe(true);
  });

  test("a share of a page there is the page's, never a second address; one elsewhere is offered", async () => {
    const w = await nested();
    await shareable(w);
    await w.t.run(async (ctx) => {
      for (const entryPath of ["Work/site/about.md", "Work/plans.md"]) {
        await ctx.db.insert("noteShares", { workspaceId: w.workspaceId, entryPath, entryKind: "note", recipientKind: "anyone", recipient: "anyone", titleInPreview: false, token: entryPath, status: "active", createdBy: w.owner, createdAt: 1 } as never);
      }
    });
    const catalog = await siteLinkCatalog(w.ctx, w.workspaceId);
    expect(catalog.entries.map((entry) => entry.objectKey)).toEqual(["Work/plans.md"]);
    expect(catalog.incomplete).toBeUndefined();
  });
});

describe("an anyone link over notes that live in the workspace's object", () => {
  const mint = (w: World, path: string) => asUser(w.t, w.owner).action(api.functions.shares.createLinkShare, { workspaceId: w.workspaceId, path });
  const refusal = async (w: World, path: string) => errorCode(await captureError(() => mint(w, path)));

  test("a note made after the move can be shared, and a private or encrypted one cannot", async () => {
    const w = await site();
    await w.make("website/new.md", NEW);
    await w.make("website/held.md", NEW);
    await w.make("website/locked.md", "---\ncontext_encryption: v1\ncontext_encryption_key: ws:k1\n---\n\n```context-encrypted\n{}\n```\n");
    w.rules([{ path: "website/held.md", visibility: "private" }]);
    expect((await mint(w, "website/new.md")).token).toEqual(expect.any(String));
    expect(await refusal(w, "website/held.md")).toBe("PATH_NOT_TEAM_VISIBLE");
    expect(await refusal(w, "website/locked.md")).toBe("PATH_ENCRYPTED");
  });

  test("a note with too many links for its facts to be held can still be shared", async () => {
    const w = await site();
    await w.make("website/big.md", `# Big\n\n${Array.from({ length: 2_001 }, (_, at) => `[[note-${at}]]`).join(" ")}\n`);
    expect((await mint(w, "website/big.md")).token).toEqual(expect.any(String));
  });

  test("an object that does not answer refuses for now, and never says the note is private", async () => {
    const w = await site();
    await w.make("website/new.md", NEW);
    vi.stubGlobal("fetch", async () => new Response("", { status: 503 }));
    expect(await refusal(w, "website/new.md")).toBe("NOT_SERVED");
  });
});
