import { describe, expect, test } from "@jest/globals";
import {
  CLEAN_URLS_FLAG,
  hasPercentEncoding,
} from "@context/shared/src/cleanUrls.cjs";
import {
  browseHref,
  noteFromPathSegments,
  noteHref,
  routeForPath,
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
    const nested = noteHref("Supa", "1-Projects/My Note.md", undefined, { cleanUrls: true });
    expect(nested).toBe("/console/supa/1-projects/my-note.md");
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
});
