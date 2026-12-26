import { describe, expect, test } from "@jest/globals";
import { attemptedHrefFrom } from "../features/auth/redirect";

/**
 * Which URL `/login?next=…` is built from.
 *
 * The rule is one line and it was wrong twice, so it is a pure function with a
 * table rather than a condition inside a layout. `attemptedHref.ts` carries the
 * measured evidence; this pins the behaviour.
 */
describe("the URL a sign-in redirect carries", () => {
  const ROUTER = "/console/@nora?slug=%40nora";

  // Both router strings were recorded in Chromium against a preview (SUPA-443),
  // by refusing the session on the Convex connection with a note open.
  describe("a session that ends on an open note", () => {
    const NOTE = "/console/alpha/inbox/quick-capture.md";
    const browser = { pathname: NOTE, search: "" };
    test.each([
      ["while the page is open", "/?slug=%40alpha"],
      ["found on reload", "/?slug=alpha&note=inbox&note=quick-capture.md"],
    ])("%s keeps the note's address", (_when, router) => {
      expect(attemptedHrefFrom(browser, router, true)).toBe(NOTE);
      expect(attemptedHrefFrom(browser, router)).toBe(router);
    });

    test("keeps the query, and reads the older /console/@workspace?note= form", () => {
      expect(
        attemptedHrefFrom({ pathname: "/console/@alpha", search: "?note=a.md" }, "/?slug=%40alpha", true),
      ).toBe("/console/@alpha?note=a.md");
    });

    test.each([
      ["another workspace", "/?slug=beta"],
      ["a click to another page", "/workspace/new?slug=alpha"],
      ["a click to the home page", "/"],
    ])("leaves the router's answer for %s", (_case, router) => {
      expect(attemptedHrefFrom(browser, router, true)).toBe(router);
    });

    test("only recovers a console address", () => {
      expect(attemptedHrefFrom({ pathname: "/alpha/inbox" }, "/?slug=alpha", true)).toBe("/?slug=alpha");
    });
  });

  test("the document's own URL wins over the router's reconstruction", () => {
    expect(
      attemptedHrefFrom(
        { pathname: "/console/@nora", search: "?note=3-resources%2Fa.md" },
        ROUTER,
      ),
    ).toBe("/console/@nora?note=3-resources%2Fa.md");
  });

  test("a path with no query is the path", () => {
    expect(attemptedHrefFrom({ pathname: "/console/@nora", search: "" }, ROUTER)).toBe(
      "/console/@nora",
    );
  });

  test("no browser URL falls back to the router — that is React Native", () => {
    // A `window` with no `location` is not an edge case, it is every native
    // build. Each of these must reach the fallback rather than being dressed
    // up as a URL: `safeNextRoute` would narrow the result to the console and
    // the note would be lost quietly instead of loudly.
    for (const browser of [
      null,
      undefined,
      {},
      { pathname: undefined },
      { pathname: null },
      { pathname: "" },
      // Not rooted, so not a path this app can return to.
      { pathname: "console/@nora", search: "?note=a.md" },
    ]) {
      expect(attemptedHrefFrom(browser, ROUTER)).toBe(ROUTER);
    }
  });

  test("a missing search is an empty one, never the string 'undefined'", () => {
    // Concatenating an absent `search` is how a redirect target picks up a
    // literal `undefined` and stops resolving to anything.
    expect(attemptedHrefFrom({ pathname: "/console/@nora" }, ROUTER)).toBe("/console/@nora");
    expect(attemptedHrefFrom({ pathname: "/console/@nora", search: null }, ROUTER)).toBe(
      "/console/@nora",
    );
  });

  test("a click inside the app returns to where it was going, not where it left", () => {
    // The homepage's "create a workspace" link, followed signed out. The
    // router has already moved to `/workspace/new`; the address bar still
    // says `/`, because expo-router writes it after the gate renders. Reading
    // the document here signed people in straight back onto the homepage.
    expect(attemptedHrefFrom({ pathname: "/", search: "" }, "/workspace/new")).toBe(
      "/workspace/new",
    );
    expect(
      attemptedHrefFrom({ pathname: "/", search: "?page=pricing" }, "/workspace/new"),
    ).toBe("/workspace/new");
  });

  test("the same path in another spelling is still the document's URL", () => {
    // `@` percent-encoded on one side, a trailing slash on the other: both
    // still name the page on screen, so its query survives.
    expect(
      attemptedHrefFrom({ pathname: "/console/%40nora/", search: "?note=a.md" }, ROUTER),
    ).toBe("/console/%40nora/?note=a.md");
  });
});
