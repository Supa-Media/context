import { describe, expect, test } from "@jest/globals";
import {
  CLEAN_URLS_FLAG,
  buildCleanPathIndex,
  hasPercentEncoding,
  resolveCleanNotePath,
} from "@context/shared/src/cleanUrls.cjs";
import { NOTE_PATHS_WAIT_MS, cleanPathIndexOf, isSignInAlias, settleNotePaths, waitsForNoteIndex } from "../features/urls/cleanUrls";
import {
  browseHref,
  noteFromPathSegments,
  noteHref,
  routeForPath,
  settingsPathRedirect,
  settingsHref,
} from "../features/console/nav";

const { FLAGS, flagProblems, todayOf } = require("../../../packages/shared/src/flags.cjs") as typeof import("../../../packages/shared/src/flags.cjs");

describe("Clean URLs (SUPA-233 Option A) — mobile/web console routing", () => {
  test("feature flag is registered, valid, and off by default (no staff rollout)", () => {
    expect(CLEAN_URLS_FLAG).toBe("urls.clean-urls");
    expect(FLAGS[CLEAN_URLS_FLAG]).toBeDefined();
    expect(FLAGS[CLEAN_URLS_FLAG]?.staff).toBeUndefined();
    expect(
      flagProblems({ [CLEAN_URLS_FLAG]: FLAGS[CLEAN_URLS_FLAG] }, todayOf()),
    ).toEqual([]);
  });

  test("preserves existing /console/@slug and ?note= URLs when flag is OFF", () => {
    expect(browseHref("supa")).toBe("/console/@supa");
    expect(noteHref("supa", "1-projects/foo.md")).toBe(
      "/console/@supa?note=1-projects%2Ffoo.md",
    );
    expect(settingsHref("supa", "storage")).toBe("/console/@supa?settings=storage");
    expect(routeForPath("/console/@supa")).toEqual({
      kind: "context",
      slug: "supa",
      view: "browse",
    });
    // Without flag, bare /console/supa falls back to landing
    expect(routeForPath("/console/supa")).toEqual({ kind: "landing" });
  });

  test("builds clean /console/<workspace>/<note-path> URLs with zero percent-encoding when flag is ON", () => {
    expect(browseHref("Supa", { cleanUrls: true })).toBe("/console/supa");
    expect(noteHref("Supa", "organization", undefined, { cleanUrls: true })).toBe(
      "/console/supa/organization",
    );
    const index = buildCleanPathIndex(["1-Projects/My Note.md"]);
    const nested = noteHref("Supa", "1-Projects/My Note.md", undefined, { cleanUrls: true, index });
    expect(nested).toBe("/console/supa/1-projects/my-note.md");
    expect(resolveCleanNotePath(index, "1-projects/my-note.md")).toBe("1-Projects/My Note.md");
    expect(hasPercentEncoding(nested)).toBe(false);
    expect(nested).not.toContain("?note=");
    expect(nested).not.toContain("?slug=");
    expect(settingsHref("Supa", "storage", { cleanUrls: true })).toBe(
      "/console/supa?settings=storage",
    );
  });

  test("parses clean console paths and preserves app-level console sections when flag is ON", () => {
    expect(routeForPath("/console/supa", { cleanUrls: true })).toEqual({
      kind: "context",
      slug: "supa",
      view: "browse",
    });
    expect(routeForPath("/console/supa/organization", { cleanUrls: true })).toEqual({
      kind: "context",
      slug: "supa",
      view: "browse",
    });
    expect(routeForPath("/console/supa/settings", { cleanUrls: true })).toEqual({
      kind: "context",
      slug: "supa",
      view: "settings",
    });
    // App sections remain app sections, never mistaken for workspaces
    expect(routeForPath("/console/search", { cleanUrls: true })).toEqual({
      kind: "app",
      section: "search",
    });
    expect(routeForPath("/console/map", { cleanUrls: true })).toEqual({
      kind: "app",
      section: "map",
    });
    expect(routeForPath("/console/connections", { cleanUrls: true })).toEqual({
      kind: "app",
      section: "connections",
    });
    expect(routeForPath("/console/shared", { cleanUrls: true })).toEqual({
      kind: "app",
      section: "shared",
    });
  });

  test("reads note paths safely from [...note] catch-all segments", () => {
    expect(noteFromPathSegments(["organization"])).toBe("organization");
    expect(noteFromPathSegments(["1-projects", "clean-urls", "brief.md"])).toBe(
      "1-projects/clean-urls/brief.md",
    );
    expect(noteFromPathSegments(["..", "secret.md"])).toBeNull();
    expect(noteFromPathSegments([])).toBeNull();
  });

  test("copied and pushed links name the note's own clean path, collisions included", () => {
    const listings = {
      "": {
        entries: [
          { kind: "folder", path: "Notes" },
          { kind: "folder", path: "notes" },
          { kind: "folder", path: "settings" },
        ],
      },
      Notes: { entries: [{ kind: "file", path: "Notes/A B.md" }, { kind: "file", path: "Notes/a&b.md" }] },
    };
    const index = cleanPathIndexOf(listings, ["notes/a-b.md"]);
    const opts = { cleanUrls: true, index };
    const hrefs = ["notes/a-b.md", "Notes/A B.md", "Notes/a&b.md"].map((path) => noteHref("supa", path, undefined, opts));
    expect(hrefs).toEqual([
      "/console/supa/notes/a-b.md",
      "/console/supa/notes-2/a-b.md",
      "/console/supa/notes-2/a-b-2.md",
    ]);
    // Each resolves back to the one stored note it was made for.
    for (const [i, path] of ["notes/a-b.md", "Notes/A B.md", "Notes/a&b.md"].entries()) {
      const segments = hrefs[i]!.slice("/console/supa/".length).split("/");
      expect(resolveCleanNotePath(index, noteFromPathSegments(segments)!)).toBe(path);
    }
    // A folder called settings never takes /console/<ws>/settings (the Settings route).
    expect(noteHref("supa", "settings", undefined, opts)).toBe("/console/supa/settings-2");
  });

  test("with no index, a path that is not already clean keeps its ?note= link rather than a guess", () => {
    expect(noteHref("supa", "Notes/A B.md", undefined, { cleanUrls: true })).toBe(
      "/console/@supa?note=Notes%2FA%20B.md",
    );
    expect(noteHref("supa", "notes/a-b.md", undefined, { cleanUrls: true })).toBe("/console/supa/notes/a-b.md");
  });

  test("only /console/<ws>/settings itself is the settings view", () => {
    expect(routeForPath("/console/supa/settings-2/x.md", { cleanUrls: true })).toEqual({
      kind: "context",
      slug: "supa",
      view: "browse",
    });
  });

  test("flags-on defects (#985): sign-in aliases, settings redirect target, bounded index wait", () => {
    for (const name of ["sign-in", "Sign-Up", "signin", "SIGNUP"]) expect(isSignInAlias(name)).toBe(true);
    for (const name of ["lumio", "login", "sign"]) expect(isSignInAlias(name)).toBe(false);
    expect(settingsHref("lumio", undefined, { cleanUrls: true })).toBe(
      `${browseHref("lumio", { cleanUrls: true })}?settings=home`,
    );
    expect(settingsHref("lumio", undefined, { cleanUrls: true })).not.toBe(settingsHref("lumio"));
    expect(NOTE_PATHS_WAIT_MS).toBeGreaterThan(0);
    expect(NOTE_PATHS_WAIT_MS).toBeLessThanOrEqual(5_000);
    expect(settleNotePaths(null)).toEqual([]);
    expect(settleNotePaths(["a.md"])).toEqual(["a.md"]);
  });
});

describe("Clean URLs: a clean-form address opens without waiting for the index", () => {
  const base = { cleanUrls: true, resolved: null, indexed: false };
  // Dev, 2026-12-21: a cold note link sat on its skeleton for up to 4 s while
  // the whole workspace's path list loaded. Sabotage: returning true for every
  // unresolved address (the old rule) fails the first expectation.
  test("a lossless path opens at once; one that needs the index waits", () => {
    expect(waitsForNoteIndex({ ...base, requested: "projects/instant-pages/about.md" })).toBe(false);
    expect(waitsForNoteIndex({ ...base, requested: "/projects/x.md/" })).toBe(false);
    expect(waitsForNoteIndex({ ...base, requested: "Notes/A B.md" })).toBe(true);
    expect(waitsForNoteIndex({ ...base, requested: "Projects/x.md" })).toBe(true);
  });

  test("nothing waits once resolved, once indexed, with no note, or with clean URLs off", () => {
    expect(waitsForNoteIndex({ ...base, requested: "Notes/A B.md", resolved: "Notes/A B.md" })).toBe(false);
    expect(waitsForNoteIndex({ ...base, requested: "Notes/A B.md", indexed: true })).toBe(false);
    expect(waitsForNoteIndex({ ...base, requested: "Notes/A B.md", indexed: undefined })).toBe(false);
    expect(waitsForNoteIndex({ ...base, requested: null })).toBe(false);
    expect(waitsForNoteIndex({ ...base, cleanUrls: false, requested: "Notes/A B.md" })).toBe(false);
  });

  test("a lossless path that is stored is the item the index gives it, ahead of look-alikes", () => {
    const index = cleanPathIndexOf(
      { "": { entries: [{ kind: "folder", path: "Projects" }, { kind: "folder", path: "projects" }] },
        projects: { entries: [{ kind: "file", path: "projects/a.md" }, { kind: "file", path: "projects/A.md" }] } },
      [],
    );
    expect(index.toStored.get("projects/a.md")).toBe("projects/a.md");
  });
});

describe("Clean URLs build-time env flag", () => {
  test("reads EXPO_PUBLIC_CLEAN_URLS as a literal process.env member so Expo inlines it", () => {
    // `process.env?.X` is not inlined by Expo; the flags-on preview then never read the env on.
    const source = require("node:fs").readFileSync(require("node:path").join(__dirname, "../features/urls/cleanUrls.ts"), "utf8") as string;
    expect(source).toContain("process.env.EXPO_PUBLIC_CLEAN_URLS");
    expect(source).not.toMatch(/process\.env\?\./);
    // A browser has no `process` global, so a `typeof process` guard reads false on web.
    expect(source).not.toMatch(/typeof process/);
  });
});

describe("Clean URLs: the console layout reads the context from a bare segment", () => {
  // Replay of the flags-on preview defect (pr1015, 2026-12-19): /console/lumio/<note> stayed on the skeleton and
  // /console/lumio/settings opened the default workspace, because the layout read the route without the flag.
  test("a bare workspace segment is a context route only with the flag", () => {
    expect(routeForPath("/console/lumio/1-projects/pulse-launch/brief.md")).toEqual({ kind: "landing" });
    expect(routeForPath("/console/lumio/1-projects/pulse-launch/brief.md", { cleanUrls: true })).toMatchObject({
      kind: "context",
      slug: "lumio",
    });
  });

  test("the layout passes the flag to routeForPath", () => {
    const source = require("node:fs").readFileSync(
      require("node:path").join(__dirname, "../app/(app)/(workspace)/_layout.tsx"),
      "utf8",
    ) as string;
    expect(source).toMatch(/routeForPath\(pathname, \{ cleanUrls \}\)/);
    expect(source).not.toMatch(/routeForPath\(pathname\)/);
  });
});

describe("Clean URLs: the settings path form is redirected by the layout", () => {
  // Replay (pr1015, 2026-12-19): /console/lumio/settings and /console/@lumio/settings stayed on the default
  // workspace with no Settings on wide layouts; /console/lumio?settings=home opened it.
  test("sends the clean settings path to the query form", () => {
    const route = routeForPath("/console/lumio/settings", { cleanUrls: true });
    expect(settingsPathRedirect(route, true)).toEqual({ action: "redirect", href: "/console/lumio?settings=home" });
  });

  test("sends the @ settings path to the @ query form with the flag off", () => {
    const route = routeForPath("/console/@lumio/settings");
    expect(settingsPathRedirect(route, false)).toEqual({ action: "redirect", href: "/console/@lumio?settings=home" });
  });

  test("leaves Browse and app routes alone", () => {
    expect(settingsPathRedirect(routeForPath("/console/lumio", { cleanUrls: true }), true)).toBeNull();
    expect(settingsPathRedirect(routeForPath("/console/@lumio"), false)).toBeNull();
    expect(settingsPathRedirect(routeForPath("/console"), false)).toBeNull();
  });
});
