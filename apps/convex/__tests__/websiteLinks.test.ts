import { describe, expect, test } from "vitest";
import { rewriteLinks } from "@context/shared/src/linkRewrite";
import { indexByName } from "@context/shared/src/links";
import {
  rewriteWebsiteLinks,
  websiteReferencedSharePaths,
  type WebsiteLinkCatalogEntry,
} from "../../../packages/website/src/links";

const catalog: WebsiteLinkCatalogEntry[] = [
  {
    kind: "route",
    objectKey: "website/index.md",
    href: "/",
    audience: "public",
    sourceEtag: "index-etag",
  },
  {
    kind: "route",
    objectKey: "website/about.md",
    href: "/about",
    audience: "public",
    sourceEtag: "about-etag",
  },
  {
    kind: "share",
    objectKey: "1-projects/shared.md",
    href: "/s/public-token",
    audience: "public",
    sourceEtag: null,
  },
];

const options = {
  fromPath: "website/index.md",
  handle: "atlas",
  ownedHosts: ["notes.atlas.test"],
  catalog,
};

describe("website link publication", () => {
  // The two shapes a repair writes for a note moved to the top level that shares its name with another
  // (`topLevelPath`, `packages/shared/src/links.ts`). Written `/x.md`, the inline one would be a page's address.
  test("a link a repair wrote to a shared note at the top level still reaches it", () => {
    const top: WebsiteLinkCatalogEntry = { kind: "share", objectKey: "x.md", href: "/s/top-token", audience: "public", sourceEtag: null };
    const nearer: WebsiteLinkCatalogEntry = { kind: "route", objectKey: "website/x.md", href: "/x", audience: "public", sourceEtag: "x-etag" };
    const page = { ...options, fromPath: "website/index.md", catalog: [...catalog, top, nearer] };
    const written = rewriteLinks("[[a/x]] and [y](a/x.md)", {
      fromPath: page.fromPath, toPath: page.fromPath, renames: new Map([["a/x.md", "x.md"]]),
      byName: indexByName(["a/x.md", "website/x.md"]), names: indexByName(["x.md", "website/x.md"]),
    });
    expect(written?.text).toBe("[[/x]] and [y](../x.md)");
    expect(websiteReferencedSharePaths("[[/x]]", page)).toEqual(["x.md"]);
    expect(websiteReferencedSharePaths("[y](../x.md)", page)).toEqual(["x.md"]);
    const published = rewriteWebsiteLinks(written!.text, page, new Set(["x.md"]));
    expect(published.match(/\/s\/top-token/g)).toHaveLength(2);
  });

  test("rewrites routes for the current host and live shares through their capability", () => {
    const markdown = [
      "[[about|About us]]",
      "[Shared](../1-projects/shared.md#details)",
      "[Private](../1-projects/private.md)",
      "[Root](/about#team)",
      "[Handle](https://context.lc/@atlas/about)",
      "[Domain](https://notes.atlas.test/about)",
      "[Elsewhere](https://example.test/about)",
    ].join("\n");

    expect(
      rewriteWebsiteLinks(markdown, options, new Set(["1-projects/shared.md"])),
    ).toBe(
      [
        "[About us](/about)",
        "[Shared](/s/public-token#details)",
        "[Private](../1-projects/private.md)",
        "[Root](/about#team)",
        "[Handle](/about)",
        "[Domain](/about)",
        "[Elsewhere](https://example.test/about)",
      ].join("\n"),
    );
  });

  test("hidden names cannot make a bare link ambiguous", () => {
    expect(
      rewriteWebsiteLinks(
        "[[about]]",
        {
          ...options,
          // Only publishable catalog entries participate in bare-name
          // resolution; a hidden second `about.md` is intentionally absent.
        },
        new Set(),
      ),
    ).toBe("[about](/about)");
  });

  test("embeds, code and unpublished targets stay non-fetching and non-clickable", () => {
    const markdown = [
      "![[about]]",
      "`[[about]]`",
      "```md",
      "[[about]]",
      "```",
      "[[missing|Missing]]",
    ].join("\n");
    expect(rewriteWebsiteLinks(markdown, options, new Set())).toBe(markdown);
  });

  test("unsafe wikilink anchors cannot break out of the generated Markdown target", () => {
    const markdown = "[[about#) forged content|About]]";
    expect(rewriteWebsiteLinks(markdown, options, new Set())).toBe(markdown);
  });

  test("only referenced share paths are offered for a live team-scope check", () => {
    expect(
      websiteReferencedSharePaths(
        "[one](../1-projects/shared.md) [two](../1-projects/shared.md) [[about]]",
        options,
      ),
    ).toEqual(["1-projects/shared.md"]);
  });

  test("two publishable notes with one bare name link the nearer, and stay plain text on a tie", () => {
    const route = (objectKey: string, href: string): WebsiteLinkCatalogEntry => ({
      kind: "route",
      objectKey,
      href,
      audience: "public",
      sourceEtag: `${href}-etag`,
    });
    // The one beside the page wins (the owner, 2026-10-20: a bare name opens the nearest note).
    const nested = [...catalog, route("website/team/about.md", "/team/about")];
    expect(rewriteWebsiteLinks("[[about]]", { ...options, catalog: nested }, new Set())).toBe("[about](/about)");
    // Two equally far away are still a guess.
    const tied = [...catalog.filter((entry) => entry.objectKey !== "website/about.md"), route("website/team/about.md", "/team/about"), route("website/crew/about.md", "/crew/about")];
    expect(rewriteWebsiteLinks("[[about]]", { ...options, catalog: tied }, new Set())).toBe("[[about]]");
  });

  /*
    A page whose file name has a space in it is the ordinary case — `Public
    Worship.md` is served at `/Harbor Choir` — and every way of linking to it
    came out as plain text on nora.co's home page: the rewritten target carried
    a raw space, which ends a Markdown link target, and a target the author
    wrote with `%20` was refused as unsafe before it was ever looked up.
  */
  describe("a page whose name has a space in it", () => {
    const spaced: WebsiteLinkCatalogEntry[] = [
      ...catalog,
      {
        kind: "route",
        objectKey: "website/Harbor Choir.md",
        href: "/Harbor Choir",
        audience: "public",
        sourceEtag: "pw-etag",
      },
    ];
    const withSpaced = { ...options, catalog: spaced };

    test("every way of naming it becomes one encoded, followable link", () => {
      const markdown = [
        "[[Harbor Choir]]",
        "[[Harbor Choir|PW]]",
        "[Harbor Choir](Harbor%20Choir.md)",
        "[Harbor Choir](<Harbor Choir.md>)",
        "[Harbor Choir](/Harbor%20Choir)",
        "[Harbor Choir](https://notes.atlas.test/Harbor%20Choir#top)",
      ].join("\n");
      expect(rewriteWebsiteLinks(markdown, withSpaced, new Set())).toBe(
        [
          "[Harbor Choir](/Harbor%20Choir)",
          "[PW](/Harbor%20Choir)",
          "[Harbor Choir](/Harbor%20Choir)",
          "[Harbor Choir](</Harbor%20Choir>)",
          "[Harbor Choir](/Harbor%20Choir)",
          "[Harbor Choir](/Harbor%20Choir#top)",
        ].join("\n"),
      );
    });

    test("a route written in another case finds the page", () => {
      // Routes are case-insensitive on the way in (`websiteRouteLookupKey`),
      // so the link that works in a browser bar works in a note.
      expect(rewriteWebsiteLinks("[About](/About)", withSpaced, new Set())).toBe(
        "[About](/about)",
      );
    });

    test("an encoded slash or backslash is not a way to invent a path", () => {
      const markdown = "[x](/Public%2FWorship) [y](/about%5C..)";
      expect(rewriteWebsiteLinks(markdown, withSpaced, new Set())).toBe(markdown);
    });
  });
});
