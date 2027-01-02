/**
 * `/site/revision` and `/site/page`: what the router keeps at the edge so a
 * site's page is read from the bucket once per Publish, not once per visit.
 *
 * The copy is handed to anyone, so it is answered as an anonymous visitor
 * whatever credentials arrive; a members-only page is only ever "sign in".
 * The revision holds still across a save and moves on Publish, which is what
 * makes a copy per revision correct. "Unavailable" is never kept, because a
 * bucket that did not answer looks exactly like it.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { asUser } from "./fixtures.helpers";
import { fixture, pressPublish, publish, type Fixture, writeNote } from "./website.helpers";

// Each test keys a workspace and runs its tree to the end, which takes longer than the default five seconds.
vi.setConfig({ testTimeout: 30_000 });

afterEach(() => vi.unstubAllGlobals());

const MEMBERS_ONLY = "Only members read this.";

async function site(): Promise<Fixture> {
  const f = await fixture();
  f.backend.seed("website/index.md", "---\ntitle: Home\nnav: 1\n---\n\nPublished words\n");
  f.backend.seed("website/team.md", `---\ntitle: Team\naudience: members\n---\n\n${MEMBERS_ONLY}\n`);
  await publish(f);
  return f;
}

async function post(f: Fixture, path: string, body: unknown, as?: Fixture["owner"]): Promise<Response> {
  const init = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  return as === undefined ? await f.t.fetch(path, init) : await asUser(f.t, as).fetch(path, init);
}

type Answer = { revision: string | null; cacheable: boolean; address: Record<string, unknown> };
const page = async (f: Fixture, body: unknown, as?: Fixture["owner"]) =>
  (await (await post(f, "/site/page", body, as)).json()) as Answer;
const revision = async (f: Fixture, handle: string) =>
  ((await (await post(f, "/site/revision", { handle })).json()) as { revision: string | null }).revision;

describe("/site/page", () => {
  test("a published page, with the revision it belongs to and exactly the named fields", async () => {
    const f = await site();
    const answer = await page(f, { handle: "atlas", routePath: "/" });
    // `memberParts`: the site has a members-only page, so a signed-in member may be shown more.
    expect(Object.keys(answer).sort()).toEqual(["address", "cacheable", "memberParts", "revision"]);
    expect(answer.revision).toBe(await revision(f, "atlas"));
    expect(answer.cacheable).toBe(true);
    expect(Object.keys(answer.address).sort()).toEqual(
      ["audience", "description", "kind", "markdown", "navigation", "routePath", "siteName", "title"],
    );
    expect(answer.address).toMatchObject({ kind: "page", title: "Home", siteName: "Atlas Studio" });
    expect(answer.address.markdown).toContain("Published words");
    expect(answer.address.navigation).toEqual([{ title: "Home", routePath: "/" }]);
  });

  test("a member is answered as anybody, so a kept copy never holds a members-only page", async () => {
    const f = await site();
    const answer = await page(f, { handle: "atlas", routePath: "/team" }, f.owner);
    expect(answer.address.kind).toBe("authentication_required");
    expect(JSON.stringify(answer)).not.toContain(MEMBERS_ONLY);
  });

  test("an unavailable answer is never kept, and a malformed ask is one of them", async () => {
    const f = await site();
    expect(await page(f, { handle: "atlas", routePath: "/nowhere" })).toMatchObject({
      cacheable: false,
      address: { kind: "unavailable" },
    });
    expect(await page(f, { handle: "atlas" })).toEqual({
      revision: null,
      cacheable: false,
      address: { kind: "unavailable", siteName: null, navigation: [] },
    });
    expect(await page(f, { handle: "nobody", routePath: "/" })).toMatchObject({ revision: null, cacheable: false });
  });

  test("the page keeps its published words across a save, under the same revision", async () => {
    const f = await site();
    const before = await page(f, { handle: "atlas", routePath: "/" });
    await writeNote(f, "website/index.md", "---\ntitle: Home\nnav: 1\n---\n\nHalf-typed words\n");
    const after = await page(f, { handle: "atlas", routePath: "/" });
    expect(after.revision).toBe(before.revision);
    expect(after.address.markdown).toContain("Published words");
  });
});

describe("/site/page asked only to check", () => {
  const check = async (f: Fixture, routePath: string, as?: Fixture["owner"]) =>
    (await (await post(f, "/site/page", { handle: "atlas", routePath, check: true }, as)).json()) as Record<string, unknown>;

  test("answers the kind and the revision, and no word of any page", async () => {
    const f = await site();
    const now = await revision(f, "atlas");
    expect(await check(f, "/")).toEqual({ revision: now, kind: "page" });
    // Nobody's sign-in is read, so what it says is true of the copy anyone is handed.
    expect(await check(f, "/team", f.owner)).toEqual({ revision: now, kind: "authentication_required" });
    expect(await check(f, "/nowhere")).toEqual({ revision: now, kind: "unavailable" });
  });

  test("a note restricted since Publish is not answered as a page", async () => {
    for (const line of ["audience: members", "draft: true"]) {
      const f = await site();
      await writeNote(f, "website/index.md", `---\ntitle: Home\nnav: 1\n${line}\n---\n\nPublished words\n`);
      expect((await check(f, "/")).kind).not.toBe("page");
    }
  });

  test("a save that changes only words still stands", async () => {
    const f = await site();
    await writeNote(f, "website/index.md", "---\ntitle: Home\nnav: 1\n---\n\nHalf-typed words\n");
    expect((await check(f, "/")).kind).toBe("page");
  });
});

test("the page carries the workspace's icon, and no site without members-only parts says it has them", async () => {
  const f = await fixture();
  f.backend.seed("website/index.md", "---\ntitle: Home\n---\n\nWords\n");
  await publish(f);
  await f.t.run(async (ctx) => await ctx.db.patch(f.workspaceId, { icon: { kind: "emoji", emoji: "🌱" } }));
  const answer = await page(f, { handle: "atlas", routePath: "/" });
  expect(answer.address.siteIcon).toBe("🌱");
  expect(answer).not.toHaveProperty("memberParts");
});

describe("/site/revision", () => {
  test("answers for any site, moves on Publish, and is null for a handle with no site", async () => {
    const f = await site();
    const first = await revision(f, "atlas");
    expect(first).toEqual(expect.any(String));
    await writeNote(f, "website/index.md", "---\ntitle: Home\nnav: 1\n---\n\nNew words\n");
    expect(await revision(f, "atlas")).toBe(first);
    await pressPublish(f);
    const second = await revision(f, "atlas");
    expect(second).not.toBe(first);
    expect((await page(f, { handle: "atlas", routePath: "/" })).address.markdown).toContain("New words");
    expect(await revision(f, "nobody")).toBeNull();
    expect(await revision(f, "")).toBeNull();
  });
});

test("/site/revision says when a signed-in member may be shown more, and only then", async () => {
  const f = await site();
  const ask = async (routePath: string) => await (await post(f, "/site/revision", { handle: "atlas", routePath })).json();
  expect(await ask("/")).toMatchObject({ page: "published", memberParts: true });
  expect(await ask("/team")).not.toHaveProperty("memberParts");
  await writeNote(f, "website/team.md", "---\ntitle: Team\ndraft: true\n---\n\nTeam\n");
  await pressPublish(f);
  expect(await ask("/")).not.toHaveProperty("memberParts");
});

describe("/site/revision with a page's address", () => {
  const standing = async (f: Fixture, handle: string, routePath: string, as?: Fixture["owner"]) =>
    ((await (await post(f, "/site/revision", { handle, routePath }, as)).json()) as { page: string }).page;

  test("only a page anyone may open is published; members-only, draft, absent and no site are one answer", async () => {
    const f = await site();
    expect(await standing(f, "atlas", "/")).toBe("published");
    expect(await standing(f, "atlas", "/index")).toBe("published");
    for (const path of ["/team", "/nowhere", "/../team", "team"]) expect(await standing(f, "atlas", path)).toBe("missing");
    expect(await standing(f, "nobody", "/")).toBe("missing");
    // Who asks changes nothing: the owner's own sign-in is not read.
    expect(await standing(f, "atlas", "/team", f.owner)).toBe("missing");
    await writeNote(f, "website/plans.md", "---\ntitle: Plans\ndraft: true\n---\n\nNot yet\n");
    await pressPublish(f);
    expect(await standing(f, "atlas", "/plans")).toBe("missing");
  });

  test("a page restricted a moment ago serves no word of it, whatever this answers", async () => {
    const f = await site();
    await writeNote(f, "website/index.md", "---\ntitle: Home\nnav: 1\naudience: members\n---\n\nPublished words\n");
    const answer = await page(f, { handle: "atlas", routePath: "/" });
    expect(answer.address.kind).not.toBe("page");
    expect(JSON.stringify(answer)).not.toContain("Published words");
  });
});

test("nothing is kept while a restriction is pending", async () => {
  const f = await site();
  await f.t.run(async (ctx) => {
    const state = await ctx.db
      .query("websiteStates")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", f.workspaceId))
      .unique();
    await ctx.db.patch(state!._id, {
      routeGeneration: (state!.routeGeneration ?? 0) + 1,
      routeUnsafeGeneration: (state!.routeGeneration ?? 0) + 1,
    });
  });
  // Its rows still hold the page being restricted, so no page of the site is told from another.
  for (const routePath of ["/", "/team", "/nowhere"]) {
    expect(await (await post(f, "/site/revision", { handle: "atlas", routePath })).json()).toMatchObject({ page: "unknown" });
  }
  const answer = await page(f, { handle: "atlas", routePath: "/" });
  expect(answer.revision).toMatch(/:pending$/);
  expect(answer.cacheable).toBe(false);
});

describe("while the workspace's object can't say what is shared", () => {
  test("a page of the site is still served at its own address, and no answer is kept", async () => {
    const f = await site();
    const open = async (routePath: string) => await page(f, { handle: "atlas", routePath });
    const named = await open("/nothing-here");
    expect(named.address.kind).toBe("unavailable");
    vi.stubEnv("NO_OBJECTS", "1");
    const home = await open("/");
    expect(home.address.kind).toBe("page");
    // Its links to shared notes may be missing, so the router serves the copy it held.
    expect(home).toMatchObject({ cacheable: false, stale: true });
    // No page is here, and a link may be: the link's own page asks.
    expect(await open("/nothing-here")).toMatchObject({ cacheable: false, stale: true, address: { kind: "legacy_short_link", slug: "nothing-here" } });
  });

  test("a page found only by its file is the page, never a link that may not exist", async () => {
    const f = await fixture();
    await writeNote(f, "website/Summer Camp.md", "---\ntitle: Camp\n---\n\nCamp\n");
    await publish(f);
    vi.stubEnv("NO_OBJECTS", "1");
    expect((await page(f, { handle: "atlas", routePath: "/summer-camp" })).address).toMatchObject({ kind: "page", title: "Camp" });
  });
});
