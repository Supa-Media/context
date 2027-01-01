/**
 * Public website resolution is one server decision: handle, lifecycle,
 * derivative freshness, audience, membership and current bucket bytes are
 * checked before any Markdown is returned.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { asUser, copyTree, readIntoTree } from "./fixtures.helpers";
import { fixture, pressPublish, publish, writeNote } from "./website.helpers";
import { setTier } from "./rowAccess.helpers";

// Each test keys a workspace and runs the tree to its end, which takes longer than the default five seconds.
vi.setConfig({ testTimeout: 30_000 });

afterEach(() => vi.unstubAllGlobals());

describe("public website resolution", () => {
  test("serves a public page from current bucket bytes with public navigation", async () => {
    const f = await fixture();
    f.backend.seed(
      "website/index.md",
      "---\ntitle: Home\ndescription: Hello there.\nnav: 2\n---\n\n# Welcome\n",
    );
    f.backend.seed(
      "website/about.md",
      "---\ntitle: About\nnav: 1\n---\n\nAbout us\n",
    );
    f.backend.seed(
      "website/team.md",
      "---\ntitle: Team\naudience: members\nnav: 0\n---\n\nTeam\n",
    );
    await publish(f);

    await expect(
      f.t.action(api.functions.websites.resolvePage, {
        handle: "@ATLAS",
        routePath: "/",
      }),
    ).resolves.toEqual({
      kind: "page",
      siteName: "Atlas Studio",
      routePath: "/",
      audience: "public",
      title: "Home",
      description: "Hello there.",
      markdown: "# Welcome\n",
      navigation: [
        { routePath: "/about", title: "About" },
        { routePath: "/", title: "Home" },
      ],
    });
  }, 15_000);

  test("an address that names a page by its file opens the page that file publishes", async () => {
    // `index.md` publishes at `/`, so a link to `/index` (the file's name) is a
    // natural slip; it opens the page rather than "Nothing here", and a page's
    // own link to it is rewritten to the real address.
    const f = await fixture();
    f.backend.seed("website/index.md", "---\ntitle: Home\n---\n\n[Home](/index) [About](/about.md) [Blog](/blog/index)\n");
    f.backend.seed("website/about.md", "---\ntitle: About\n---\n\nAbout\n");
    f.backend.seed("website/blog/index.md", "---\ntitle: Blog\n---\n\nPosts\n");
    await publish(f);

    const open = (routePath: string) => f.t.action(api.functions.websites.resolvePage, { handle: "atlas", routePath });
    await expect(open("/index")).resolves.toMatchObject({ kind: "page", routePath: "/", title: "Home" });
    await expect(open("/INDEX/")).resolves.toMatchObject({ kind: "page", routePath: "/", title: "Home" });
    await expect(open("/index.md")).resolves.toMatchObject({ kind: "page", routePath: "/", title: "Home" });
    await expect(open("/blog/index")).resolves.toMatchObject({ kind: "page", routePath: "/blog", title: "Blog" });
    await expect(open("/about.md")).resolves.toMatchObject({ kind: "page", routePath: "/about", title: "About" });
    await expect(open("/nope/index")).resolves.toMatchObject({ kind: "unavailable" });
    await expect(open("/")).resolves.toMatchObject({
      kind: "page",
      markdown: "[Home](/) [About](/about) [Blog](/blog)\n",
    });
    await expect(
      f.t.action(api.functions.websites.resolveAddress, { handle: "atlas", routePath: "/index" }),
    ).resolves.toMatchObject({ kind: "page", routePath: "/" });
  });

  test("a page with spaces or capitals in its name opens at the address context.lc writes for it too", async () => {
    // context.lc answers `/atlas/Summer%20Camp` with a 301 to `/atlas/summer-camp` (`infra/router/src/cleanUrls.ts`), which
    // was "Nothing here": nothing is published under that spelling (a real site, 2027-01-01).
    const f = await fixture();
    f.backend.seed("website/Summer Camp.md", "---\ntitle: Camp\n---\n\nCamp\n");
    f.backend.seed("website/Team Only.md", "---\ntitle: Team\naudience: members\n---\n\nTeam\n");
    f.backend.seed("website/Open Day.md", "---\ntitle: One\n---\n\nOne\n");
    f.backend.seed("website/Open, Day.md", "---\ntitle: Two\n---\n\nTwo\n");
    f.backend.seed("website/Big News.md", "---\ntitle: Spaced\n---\n\nSpaced\n");
    f.backend.seed("website/big-news.md", "---\ntitle: Dashed\n---\n\nDashed\n");
    await publish(f);

    const open = (routePath: string) => f.t.action(api.functions.websites.resolveAddress, { handle: "atlas", routePath });
    for (const address of ["/Summer Camp", "/summer camp", "/summer-camp"]) {
      await expect(open(address), address).resolves.toMatchObject({ kind: "page", routePath: "/Summer Camp", title: "Camp" });
    }
    await expect(open("/team-only")).resolves.toMatchObject({ kind: "authentication_required" });
    await expect(open("/big-news")).resolves.toMatchObject({ title: "Dashed" }); // its own address wins
    await expect(open("/open-day")).resolves.toMatchObject({ kind: "unavailable" }); // two pages clean to it: neither is guessed
    await expect(open("/summer-camps")).resolves.toMatchObject({ kind: "unavailable" });
  });

  test("a cast block is the homepage's script and never reaches another site's page", async () => {
    const f = await fixture();
    f.backend.seed(
      "website/index.md",
      "---\ntitle: Home\n---\n\n# Welcome\n\n```cast\n@maya types: hello\n```\n\nBye\n",
    );
    await publish(f);

    const page = await f.t.action(api.functions.websites.resolvePage, { handle: "@ATLAS", routePath: "/" });
    expect(page).toMatchObject({ kind: "page", markdown: "# Welcome\n\nBye\n" });
  });

  test("a join block places the homepage's waitlist field and never reaches another site's page", async () => {
    const f = await fixture();
    f.backend.seed("website/index.md", "---\ntitle: Home\n---\n\n# Welcome\n\n```join\n```\n\nBye\n");
    await publish(f);

    const page = await f.t.action(api.functions.websites.resolvePage, { handle: "@ATLAS", routePath: "/" });
    expect(page).toMatchObject({ kind: "page", markdown: "# Welcome\n\nBye\n" });
  });

  test("publishes only live routes and currently readable anyone-shares as links", async () => {
    const f = await fixture();
    f.backend.seed(
      "website/index.md",
      [
        "---",
        "title: Home",
        "---",
        "",
        "[[about|About us]]",
        "[Shared](../1-projects/shared.md#details)",
        "[Private](../1-projects/private.md)",
        "[[draft|Draft]]",
      ].join("\n"),
    );
    f.backend.seed("website/about.md", "---\ntitle: About\n---\n\nAbout\n");
    f.backend.seed(
      "website/draft.md",
      "---\ntitle: Draft\ndraft: true\n---\n\nSecret draft\n",
    );
    f.backend.seed("1-projects/shared.md", "# Shared\n");
    f.backend.seed("1-projects/private.md", "# Private\n");
    await copyTree(f.t, f.workspaceId);
    await setTier(f.t, {
        workspaceId: f.workspaceId,
        path: "1-projects",
        visibility: "team",
      },
    );
    await copyTree(f.t, f.workspaceId);
    await setTier(f.t, {
      workspaceId: f.workspaceId,
      path: "1-projects/private.md",
      visibility: "private",
    });
    await copyTree(f.t, f.workspaceId);
    await setTier(f.t, {
      workspaceId: f.workspaceId,
      path: "website/draft.md",
      visibility: "team",
    });
    const { token } = await asUser(f.t, f.owner).action(
      api.functions.shares.createLinkShare,
      { workspaceId: f.workspaceId, path: "1-projects/shared.md" },
    );
    await asUser(f.t, f.owner).action(api.functions.shares.createLinkShare, {
      workspaceId: f.workspaceId,
      path: "website/draft.md",
    });
    await publish(f);

    const resolved = await f.t.action(api.functions.websites.resolvePage, {
      handle: "atlas",
      routePath: "/",
    });
    expect(resolved).toMatchObject({
      kind: "page",
      markdown: [
        "[About us](/about)",
        `[Shared](/s/${token}#details)`,
        "[Private](../1-projects/private.md)",
        "[[draft|Draft]]",
      ].join("\n"),
    });

    await setTier(f.t, {
      workspaceId: f.workspaceId,
      path: "1-projects/shared.md",
      visibility: "private",
    });
    await expect(
      f.t.action(api.functions.websites.resolvePage, {
        handle: "atlas",
        routePath: "/",
      }),
    ).resolves.toMatchObject({
      kind: "page",
      markdown: expect.stringContaining(
        "[Shared](../1-projects/shared.md#details)",
      ),
    });
  });

  test("evaluates folder lists from only the notes this public viewer may open", async () => {
    const f = await fixture();
    f.backend.seed(
      "website/index.md",
      [
        "---",
        "title: Home",
        "---",
        "",
        "```list",
        "from: website",
        "sort: title",
        "```",
        "",
        "```list",
        "from: 1-projects",
        "sort: title",
        "```",
      ].join("\n"),
    );
    f.backend.seed("website/about.md", "---\ntitle: About\n---\n\nAbout\n");
    f.backend.seed(
      "website/members.md",
      "---\ntitle: Members\naudience: members\n---\n\nMembers\n",
    );
    f.backend.seed(
      "website/draft.md",
      "---\ntitle: Hidden draft\ndraft: true\n---\n\nDraft\n",
    );
    f.backend.seed(
      "1-projects/shared.md",
      "---\ntitle: Shared project\n---\n\nShared\n",
    );
    f.backend.seed(
      "1-projects/private.md",
      "---\ntitle: Private project\n---\n\nPrivate\n",
    );
    await copyTree(f.t, f.workspaceId);
    await setTier(f.t, { workspaceId: f.workspaceId, path: "1-projects", visibility: "team" },
    );
    await setTier(f.t, {
      workspaceId: f.workspaceId,
      path: "1-projects/private.md",
      visibility: "private",
    });
    const { token } = await asUser(f.t, f.owner).action(
      api.functions.shares.createLinkShare,
      { workspaceId: f.workspaceId, path: "1-projects/shared.md" },
    );
    await publish(f);

    const resolved = await f.t.action(api.functions.websites.resolvePage, {
      handle: "atlas",
      routePath: "/",
    });
    expect(resolved).toMatchObject({ kind: "page" });
    if (resolved.kind !== "page") throw new Error("expected a website page");
    expect(resolved.markdown).toContain("[About](/about)");
    expect(resolved.markdown).toContain(`[Shared project](/s/${token})`);
    expect(resolved.markdown).not.toContain("Members");
    expect(resolved.markdown).not.toContain("Hidden draft");
    expect(resolved.markdown).not.toContain("Private project");
    expect(resolved.markdown).not.toContain("```list");

    const memberView = await asUser(f.t, f.member).action(
      api.functions.websites.resolvePage,
      { handle: "atlas", routePath: "/" },
    );
    expect(memberView).toMatchObject({ kind: "page" });
    if (memberView.kind !== "page") throw new Error("expected a member page");
    expect(memberView.markdown).toContain("[Members](/members)");
  });

  test("removes a shared list row immediately when its share is revoked", async () => {
    const f = await fixture();
    f.backend.seed(
      "website/index.md",
      "---\ntitle: Home\n---\n\n```list\nfrom: 1-projects\n```\n",
    );
    f.backend.seed(
      "1-projects/shared.md",
      "---\ntitle: Shared project\n---\n\nShared\n",
    );
    await copyTree(f.t, f.workspaceId);
    await setTier(f.t, { workspaceId: f.workspaceId, path: "1-projects", visibility: "team" },
    );
    const { token } = await asUser(f.t, f.owner).action(
      api.functions.shares.createLinkShare,
      { workspaceId: f.workspaceId, path: "1-projects/shared.md" },
    );
    await publish(f);

    await expect(
      f.t.action(api.functions.websites.resolvePage, {
        handle: "atlas",
        routePath: "/",
      }),
    ).resolves.toMatchObject({
      kind: "page",
      markdown: expect.stringContaining(`[Shared project](/s/${token})`),
    });

    const [share] = await asUser(f.t, f.owner).query(
      api.functions.shares.listShares,
      { workspaceId: f.workspaceId },
    );
    await asUser(f.t, f.owner).mutation(api.functions.shares.revokeShare, {
      shareId: share.shareId,
    });

    const afterRevoke = await f.t.action(api.functions.websites.resolvePage, {
      handle: "atlas",
      routePath: "/",
    });
    expect(afterRevoke).toMatchObject({ kind: "page" });
    if (afterRevoke.kind !== "page") throw new Error("expected a website page");
    expect(afterRevoke.markdown).not.toContain("Shared project");
    expect(afterRevoke.markdown).not.toContain(token);
  });

  test("excludes a list route narrowed since Publish and invalidates the index", async () => {
    const f = await fixture();
    f.backend.seed(
      "website/index.md",
      "---\ntitle: Home\n---\n\n```list\nfrom: website\n```\n",
    );
    f.backend.seed("website/about.md", "---\ntitle: About\n---\n\nOld\n");
    await publish(f);
    await writeNote(f,
      "website/about.md",
      "---\ntitle: Secret now\naudience: members\n---\n\nChanged\n",
    );
    await readIntoTree(f.t, f.workspaceId);

    const resolved = await f.t.action(api.functions.websites.resolvePage, {
      handle: "atlas",
      routePath: "/",
    });
    expect(resolved).toMatchObject({ kind: "page" });
    if (resolved.kind !== "page") throw new Error("expected a website page");
    expect(resolved.markdown).not.toContain("About");
    expect(resolved.markdown).not.toContain("Secret now");

    const state = await f.t.run((ctx) =>
      ctx.db
        .query("websiteStates")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", f.workspaceId))
        .unique(),
    );
    expect(state?.routeGeneration).not.toBe(state?.routeReconciledGeneration);
  });

  test("a listed note whose address has a space is still a link", async () => {
    const f = await fixture();
    f.backend.seed(
      "website/index.md",
      "---\ntitle: Home\n---\n\n```list\nfrom: website\n```\n",
    );
    f.backend.seed(
      "website/Team Notes.md",
      "---\ntitle: Team Notes\n---\n\nNotes\n",
    );
    await publish(f);
    await pressPublish(f);

    const resolved = await f.t.action(api.functions.websites.resolvePage, {
      handle: "atlas",
      routePath: "/",
    });
    expect(resolved).toMatchObject({ kind: "page" });
    if (resolved.kind !== "page") throw new Error("expected a website page");
    expect(resolved.markdown).toContain("[Team Notes](/Team%20Notes)");
  });

  test("an edited published note stays listed as it was published", async () => {
    const f = await fixture();
    f.backend.seed(
      "website/index.md",
      "---\ntitle: Home\n---\n\n```list\nfrom: website\n```\n",
    );
    f.backend.seed("website/about.md", "---\ntitle: About\n---\n\nOld\n");
    await publish(f);
    await pressPublish(f);
    await writeNote(f,
      "website/about.md",
      "---\ntitle: About, half typed\n---\n\nNew\n",
    );

    const resolved = await f.t.action(api.functions.websites.resolvePage, {
      handle: "atlas",
      routePath: "/",
    });
    expect(resolved).toMatchObject({ kind: "page" });
    if (resolved.kind !== "page") throw new Error("expected a website page");
    expect(resolved.markdown).toContain("[About](/about)");
    expect(resolved.markdown).not.toContain("half typed");

    await pressPublish(f);
    const after = await f.t.action(api.functions.websites.resolvePage, {
      handle: "atlas",
      routePath: "/",
    });
    if (after.kind !== "page") throw new Error("expected a website page");
    expect(after.markdown).toContain("[About, half typed](/about)");
  });

  test("an anonymous members page returns only a server-built sign-in route", async () => {
    const f = await fixture();
    f.backend.seed(
      "website/team.md",
      "---\ntitle: Team\naudience: members\n---\n\nPrivate body\n",
    );
    await publish(f);
    const before = f.backend.requests.length;

    await expect(
      f.t.action(api.functions.websites.resolvePage, {
        handle: "atlas",
        routePath: "/team",
      }),
    ).resolves.toEqual({
      kind: "authentication_required",
      siteName: "Atlas Studio",
      navigation: [],
      signInPath: "/login?next=%2F%40atlas%2Fteam",
    });
    expect(f.backend.requests).toHaveLength(before);
  });

  test("a current member may read a members page", async () => {
    const f = await fixture();
    f.backend.seed(
      "website/team.md",
      "---\ntitle: Team\naudience: members\n---\n\nPrivate body\n",
    );
    await publish(f);

    await expect(
      asUser(f.t, f.member).action(api.functions.websites.resolvePage, {
        handle: "atlas",
        routePath: "/team",
      }),
    ).resolves.toMatchObject({
      kind: "page",
      audience: "members",
      markdown: "Private body\n",
    });
  });

  test("revoking membership removes access before the next bucket read", async () => {
    const f = await fixture();
    f.backend.seed(
      "website/team.md",
      "---\ntitle: Team\naudience: members\n---\n\nPrivate body\n",
    );
    await publish(f);
    const member = asUser(f.t, f.member);
    await expect(
      member.action(api.functions.websites.resolvePage, {
        handle: "atlas",
        routePath: "/team",
      }),
    ).resolves.toMatchObject({ kind: "page" });

    const membership = await f.t.run((ctx) =>
      ctx.db
        .query("workspaceMembers")
        .withIndex("by_workspace_user", (q) =>
          q.eq("workspaceId", f.workspaceId).eq("userId", f.member),
        )
        .unique(),
    );
    await f.t.run((ctx) => ctx.db.delete(membership!._id));
    const before = f.backend.requests.length;

    await expect(
      member.action(api.functions.websites.resolvePage, {
        handle: "atlas",
        routePath: "/team",
      }),
    ).resolves.toEqual({
      kind: "unavailable",
      siteName: "Atlas Studio",
      navigation: [],
    });
    expect(f.backend.requests).toHaveLength(before);
  });

  test("a signed-in non-member gets the same unavailable shape and no bucket read", async () => {
    const f = await fixture();
    f.backend.seed(
      "website/team.md",
      "---\ntitle: Team\naudience: members\n---\n\nPrivate body\n",
    );
    await publish(f);
    const before = f.backend.requests.length;

    await expect(
      asUser(f.t, f.stranger).action(api.functions.websites.resolvePage, {
        handle: "atlas",
        routePath: "/team",
      }),
    ).resolves.toEqual({
      kind: "unavailable",
      siteName: "Atlas Studio",
      navigation: [],
    });
    expect(f.backend.requests).toHaveLength(before);
  });

  test("disabled and unknown sites expose no shell and never open storage", async () => {
    const f = await fixture();
    f.backend.seed("website/index.md", "---\ntitle: Home\n---\n\nSecret\n");
    const before = f.backend.requests.length;
    const unavailable = { kind: "unavailable", siteName: null, navigation: [] };

    await expect(
      f.t.action(api.functions.websites.resolvePage, {
        handle: "atlas",
        routePath: "/",
      }),
    ).resolves.toEqual(unavailable);
    await expect(
      f.t.action(api.functions.websites.resolvePage, {
        handle: "nobody-here",
        routePath: "/",
      }),
    ).resolves.toEqual(unavailable);
    expect(f.backend.requests).toHaveLength(before);
  });

  test("draft, problem and absent routes share one diagnostic-free answer", async () => {
    const f = await fixture();
    f.backend.seed(
      "website/draft.md",
      "---\ntitle: Draft\ndraft: true\n---\n\nDraft\n",
    );
    f.backend.seed(
      "website/broken.md",
      "---\ntitle: Broken\naudience: everyone\n---\n\nBroken\n",
    );
    await publish(f);
    const unavailable = {
      kind: "unavailable",
      siteName: "Atlas Studio",
      navigation: [],
    };

    for (const routePath of ["/draft", "/broken", "/missing"]) {
      await expect(
        f.t.action(api.functions.websites.resolvePage, {
          handle: "atlas",
          routePath,
        }),
      ).resolves.toEqual(unavailable);
    }
  });

  test("a stale index keeps the last complete menu while live bytes are changing", async () => {
    const f = await fixture();
    f.backend.seed("website/index.md", "---\ntitle: Home\nnav: 1\n---\n\nOld\n");
    await publish(f);
    await f.t.run(async (ctx) => {
      const state = await ctx.db
        .query("websiteStates")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", f.workspaceId))
        .unique();
      await ctx.db.patch(state!._id, {
        routeGeneration: (state?.routeGeneration ?? 0) + 1,
      });
    });

    await expect(
      f.t.action(api.functions.websites.resolvePage, {
        handle: "atlas",
        routePath: "/",
      }),
    ).resolves.toMatchObject({
      kind: "page",
      title: "Home",
      navigation: [{ routePath: "/", title: "Home" }],
    });
  });

  test("an incomplete autosave serves the last good page instead of Nothing here", async () => {
    const f = await fixture();
    f.backend.seed(
      "website/index.md",
      "---\ntitle: Home\nnav: 1\n---\n\nThe published page.\n",
    );
    await publish(f);

    // A text editor can persist between the opening and closing frontmatter
    // delimiters. That intermediate file is not a request to take the site
    // down; it is simply not a publishable revision yet.
    await writeNote(f,
      "website/index.md",
      "---\ntitle: Editing right now\nnav: 1\n\nHalf-written frontmatter.\n",
    );
    await expect(
      f.t.action(internal.functions.websites.reconcileWorkspace, {
        workspaceId: f.workspaceId,
      }),
    ).resolves.toBe(false);

    await expect(
      f.t.action(api.functions.websites.resolvePage, {
        handle: "atlas",
        routePath: "/",
      }),
    ).resolves.toMatchObject({
      kind: "page",
      title: "Home",
      markdown: "The published page.\n",
      navigation: [{ routePath: "/", title: "Home" }],
    });

    await writeNote(f,
      "website/index.md",
      "---\ntitle: Finished\nnav: 1\n---\n\nThe complete edit.\n",
    );
    await expect(
      f.t.action(internal.functions.websites.reconcileWorkspace, {
        workspaceId: f.workspaceId,
        publish: true,
      }),
    ).resolves.toBe(true);
    await expect(
      f.t.action(api.functions.websites.resolvePage, {
        handle: "atlas",
        routePath: "/",
      }),
    ).resolves.toMatchObject({
      kind: "page",
      title: "Finished",
      markdown: "The complete edit.\n",
    });
  });

  test("a successful website write invalidates the derivative immediately", async () => {
    const f = await fixture();
    f.backend.seed("website/index.md", "---\ntitle: Home\n---\n\nOld\n");
    await publish(f);

    await writeNote(f, "website/index.md", "---\ntitle: Home\naudience: members\n---\n\nChanged\n");
    const state = await f.t.run((ctx) =>
      ctx.db
        .query("websiteStates")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", f.workspaceId))
        .unique(),
    );
    expect(state?.routeGeneration).not.toBe(state?.routeReconciledGeneration);
    // The page became members-only: the stale public row cannot serve it.
    await expect(
      f.t.action(api.functions.websites.resolvePage, {
        handle: "atlas",
        routePath: "/",
      }),
    ).resolves.toEqual({
      kind: "unavailable",
      siteName: "Atlas Studio",
      navigation: [],
    });
  });

  test("changed source bytes are never served through a stale etag", async () => {
    const f = await fixture();
    f.backend.seed(
      "website/index.md",
      "---\ntitle: Home\nnav: 1\n---\n\nOld public body\n",
    );
    await publish(f);
    await writeNote(f,
      "website/index.md",
      "---\ntitle: Home\naudience: members\n---\n\nNew private body\n",
    );

    const resolved = await f.t.action(api.functions.websites.resolvePage, {
      handle: "atlas",
      routePath: "/",
    });
    expect(resolved).toEqual({
      kind: "unavailable",
      siteName: "Atlas Studio",
      navigation: [],
    });
    expect(JSON.stringify(resolved)).not.toContain("body");
    const state = await f.t.run((ctx) =>
      ctx.db
        .query("websiteStates")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", f.workspaceId))
        .unique(),
    );
    expect(state?.routeGeneration).not.toBe(state?.routeReconciledGeneration);
  });
});
