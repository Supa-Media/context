/**
 * `/gateway/site` — AN AGENT ON AN OWNER'S OR EDITOR'S CONNECTION CAN SEE
 * WHAT A WEBSITE WOULD PUBLISH, AND PUBLISH EXACTLY THAT.
 *
 * Decided by the owner, 2026-10-03: owners and editors may publish through
 * MCP. Editors could already press Publish in the app, so their agents get the
 * same right and no new access. What is proved here:
 *
 *  1. A member's, a stranger's and a forged token's call gets one bare `null`,
 *     and publishes nothing.
 *  2. Status names the draft (a fingerprint of what Publish would release),
 *     the published revision, the site's addresses and which pages changed.
 *  3. Publish releases the draft and answers with the new revision. Given the
 *     draft it was checked against, it refuses with a conflict when the folder
 *     changed since, and the site keeps what it had.
 *  4. A page with a problem is reported, and nothing is released.
 *  5. The audit trail records the person and the connection that published.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../../_generated/api";
import { addMember, createUser, gatewayPost } from "../fixtures.helpers";
import { siteKey } from "../../functions/lib/websites/siteVisits";
import { fixture, publish, writeNote } from "../website.helpers";
import { bodyOf, registerClient, seedConnectedClient, token } from "./fixtures.helpers";

// Each test keys a workspace and runs its tree to the end, which takes longer than the default five seconds.
vi.setConfig({ testTimeout: 30_000 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const OWNER_TEAM = token("site_owner_team");
const EDITOR = token("site_editor");
const MEMBER = token("site_member");
const STRANGER = token("site_stranger");
const CLIENT = "mcp_client_site";

async function siteFixture() {
  // Production's origin.
  vi.stubEnv("APP_ORIGIN", "https://context.lc");
  const f = await fixture();
  const editor = await createUser(f.t, "atlas-editor@example.invalid");
  await addMember(f.t, f.workspaceId, editor, "editor", f.owner);
  f.backend.seed("website/index.md", "---\ntitle: Home\nnav: 1\n---\n\n# Welcome\n");
  f.backend.seed("website/about.md", "---\ntitle: About\nnav: 2\n---\n\nFirst words\n");
  await publish(f);

  await registerClient(f.t, CLIENT);
  const grant = (userId: typeof f.owner, accessToken: string, scopes: string[], workspaceId = f.workspaceId) =>
    seedConnectedClient(f.t, { workspaceId, userId, clientId: CLIENT, accessToken, scopes });
  await grant(f.owner, OWNER_TEAM, ["context:read", "context:write"]);
  await grant(editor, EDITOR, ["context:read", "context:write"]);
  await grant(f.member, MEMBER, ["context:read", "context:write"]);
  const elsewhere = await f.t.run(async (ctx) =>
    (await ctx.db.query("workspaces").collect()).find((w) => w.slug === "atlas-elsewhere")!._id,
  );
  await grant(f.stranger, STRANGER, ["context:read", "context:write", "context:private"], elsewhere);
  return { ...f, editor };
}

type Site = Record<string, unknown> & {
  draft: string;
  pages: Array<{ path: string; address: string | null; editUrl: string | null; changed: boolean; problems: string[] }>;
};

async function site(f: Awaited<ReturnType<typeof siteFixture>>, accessToken: string, body: Record<string, unknown>) {
  const response = await gatewayPost(f.t, "/gateway/site", {
    accessToken,
    expectedWorkspaceId: f.workspaceId,
    ...body,
  });
  expect(response.status).toBe(200);
  return (await bodyOf(response)).site as Site | null;
}

const aboutText = (f: Awaited<ReturnType<typeof siteFixture>>) =>
  f.t
    .action(api.functions.websites.resolvePage, { handle: "atlas", routePath: "/about" })
    .then((page) => (page as { markdown?: string }).markdown);

describe("/gateway/site", () => {
  test("a member, a stranger and a forged token get the bare null, and nothing is published", async () => {
    const f = await siteFixture();
    await writeNote(f, "website/about.md", "---\ntitle: About\nnav: 2\n---\n\nSecond words\n");
    for (const accessToken of [MEMBER, STRANGER, token("site_forged")]) {
      expect(await site(f, accessToken, { action: "status" })).toBeNull();
      expect(await site(f, accessToken, { action: "publish" })).toBeNull();
    }
    expect(await aboutText(f)).toBe("First words\n");
  }, 15_000);

  test("status names the draft, the published revision, the addresses and the changed pages", async () => {
    const f = await siteFixture();
    const before = await site(f, EDITOR, { action: "status" });
    expect(before).toMatchObject({ enabled: true, handle: "atlas" });
    expect(before!.addresses).toEqual(["https://context.lc/@atlas"]);
    expect(before!.draft).toMatch(/^[0-9a-f]{16}$/);
    expect(before!.pages.filter((page) => page.changed)).toEqual([]);

    await writeNote(f, "website/about.md", "---\ntitle: About\nnav: 2\n---\n\nSecond words\n");
    const after = await site(f, EDITOR, { action: "status" });
    expect(after!.draft).not.toBe(before!.draft);
    expect(after!.pages.filter((page) => page.changed).map((page) => page.path)).toEqual(["website/about.md"]);
    expect(after!.pages.find((page) => page.path === "website/about.md")!.address).toBe("/about");
    expect(after!.publishedRevision).toBe(before!.publishedRevision);

    // Code a page would print as words is named on that page alone, before and after Publish.
    await writeNote(f, "website/about.md", '---\ntitle: About\nnav: 2\n---\n\n<iframe src="https://x.invalid/y"></iframe>\n');
    const shown = (await site(f, EDITOR, { action: "status" }))!.pages.filter((page) => "shownAsText" in page);
    expect(shown).toMatchObject([{ path: "website/about.md", shownAsText: ['<iframe src="https://x.invalid/y">'] }]);
  });

  test("status says how often the site was opened, under its own key, and says nothing when nobody can tell", async () => {
    const f = await siteFixture();
    expect((await site(f, EDITOR, { action: "status" }))!.visits).toBeNull();

    vi.stubEnv("CLOUDFLARE_ANALYTICS_TOKEN", "fake-token");
    vi.stubEnv("CLOUDFLARE_ANALYTICS_ACCOUNT_ID", "0".repeat(32));
    const asked: string[] = [];
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).includes("/analytics_engine/sql")) return await real(input, init);
      asked.push(String(init?.body));
      return Response.json({ data: [{ page: "/", month: "12", week: 5 }, { page: "/about", month: 3, week: 0 }] });
    });
    expect((await site(f, EDITOR, { action: "status" }))!.visits).toEqual({
      week: 5,
      month: 15,
      pages: [{ address: "/", week: 5, month: 12 }, { address: "/about", week: 0, month: 3 }],
    });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain(`index1 = '${await siteKey(f.workspaceId)}'`);
    // Somebody who may not see the site asks nothing.
    expect(await site(f, MEMBER, { action: "status" })).toBeNull();
    expect(asked).toHaveLength(1);
  });

  test("status names the app's Website settings and each page, for a person to open and write", async () => {
    const f = await siteFixture();
    await writeNote(f, "website/our story.md", "---\ntitle: Our story\n---\n\nWords\n");
    const status = await site(f, EDITOR, { action: "status" });
    expect(status!.settingsUrl).toBe("https://context.lc/console/@atlas?settings=website");
    const editUrls = Object.fromEntries(
      status!.pages.map((page) => [page.path, page.editUrl]),
    );
    expect(editUrls["website/about.md"]).toBe("https://context.lc/note/@atlas/website/about.md");
    expect(editUrls["website/our story.md"]).toBe("https://context.lc/note/@atlas/website/our%20story.md");
  });

  test("publish releases the draft it was checked against, and a stale draft is a conflict", async () => {
    const f = await siteFixture();
    await writeNote(f, "website/about.md", "---\ntitle: About\nnav: 2\n---\n\nSecond words\n");
    const checked = await site(f, EDITOR, { action: "status" });

    // Somebody saves again after the agent looked: its publish must not
    // release words it never saw.
    await writeNote(f, "website/about.md", "---\ntitle: About\nnav: 2\n---\n\nThird words\n");
    const stale = await site(f, EDITOR, { action: "publish", draft: checked!.draft });
    expect(stale).toMatchObject({ published: false, conflict: true });
    expect(stale!.draft).not.toBe(checked!.draft);
    expect(await aboutText(f)).toBe("First words\n");

    const fresh = await site(f, EDITOR, { action: "publish", draft: stale!.draft });
    expect(fresh).toMatchObject({ published: true, draft: stale!.draft, problems: [] });
    expect(typeof fresh!.revision).toBe("number");
    expect(fresh!.addresses).toEqual(["https://context.lc/@atlas"]);
    expect(await aboutText(f)).toBe("Third words\n");
    const status = await site(f, EDITOR, { action: "status" });
    expect(status!.publishedRevision).toBe(fresh!.revision);
    expect(status!.pages.filter((page) => page.changed)).toEqual([]);
  });

  test("a stylesheet saved after the check is part of the draft too", async () => {
    // A design note is drawn into every page, so a change to it is as much a
    // change to what Publish releases as a page's own words.
    const f = await siteFixture();
    await writeNote(f, "website/site.css.md", "```css\nbody { color: red; }\n```\n");
    const checked = await site(f, EDITOR, { action: "status" });
    await writeNote(f, "website/site.css.md", "```css\nbody { color: blue; }\n```\n");
    const stale = await site(f, EDITOR, { action: "publish", draft: checked!.draft });
    expect(stale).toMatchObject({ published: false, conflict: true });
  });

  test("an owner's team connection publishes without a draft, and the audit names person and connection", async () => {
    const f = await siteFixture();
    await writeNote(f, "website/about.md", "---\ntitle: About\nnav: 2\n---\n\nSecond words\n");
    expect(await site(f, OWNER_TEAM, { action: "publish" })).toMatchObject({ published: true });
    expect(await aboutText(f)).toBe("Second words\n");

    await site(f, EDITOR, { action: "publish" });
    const events = await f.t.run((ctx) => ctx.db.query("auditEvents").collect());
    const published = events.filter((event) => event.action === "website.published");
    expect(published.map((event) => [event.actorUserId, event.actorClientId])).toEqual([
      [f.owner, CLIENT],
      [f.editor, CLIENT],
    ]);
  });

  test("a page with a problem is reported with its path, and nothing is released", async () => {
    const f = await siteFixture();
    await writeNote(f, "website/about.md", "---\ntitle: About\nnav: 2\n---\n\nSecond words\n");
    await writeNote(f, "website/broken.md", "---\ntitle: Broken\naudience: everyone\n---\n\nBroken\n");
    const status = await site(f, EDITOR, { action: "status" });
    expect(status!.pages.find((page) => page.path === "website/broken.md")!.problems.length).toBeGreaterThan(0);
    const result = await site(f, EDITOR, { action: "publish" });
    expect(result).toMatchObject({ published: false });
    expect((result!.problems as Array<{ path: string }>).map((problem) => problem.path)).toContain("website/broken.md");
    expect(await aboutText(f)).toBe("First words\n");
  });

  test("a site that is off says so, and publishing it is refused with the reason", async () => {
    const f = await siteFixture();
    await f.t.run(async (ctx) => {
      const row = await ctx.db
        .query("websiteStates")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", f.workspaceId))
        .unique();
      await ctx.db.patch(row!._id, { state: "disabled" });
    });
    expect(await site(f, EDITOR, { action: "status" })).toMatchObject({ enabled: false });
    expect(await site(f, EDITOR, { action: "publish" })).toMatchObject({
      published: false,
      message: expect.stringMatching(/turn the website on/i),
    });
  });

  test("an unknown action is refused rather than read as a status or a publish", async () => {
    const f = await siteFixture();
    const response = await gatewayPost(f.t, "/gateway/site", {
      accessToken: EDITOR,
      expectedWorkspaceId: f.workspaceId,
      action: "unpublish",
    });
    expect((await bodyOf(response)).site).toBeNull();
  });
});
