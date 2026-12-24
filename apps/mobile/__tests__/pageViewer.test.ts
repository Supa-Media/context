/**
 * The page viewer's pure half (`page-viewer/viewerCore.ts`): which addresses
 * it answers, where everything else goes, and when a stored sign-in is used
 * rather than refreshed.
 *
 * Sabotage record (applied, suite run, named test observed failing, reverted):
 *  1. `pageAddressFrom` without the `.page.md` check → "answers only a page".
 *  2. `pageAddressFrom` keeping `..` → "refuses a path that climbs out".
 *  3. `tokenLasts` ignoring the margin → "a token about to run out is refreshed, not used".
 */
import { describe, expect, test } from "@jest/globals";
import { appLinkFor, authKeys, convertedNoteLink, callBody, pageAddressFrom, pageTitle, pictureDataUrl, tokenLasts } from "../page-viewer/viewerCore";

function jwt(expiresInMs: number, now: number): string {
  const encode = (value: object) => btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${encode({ alg: "RS256" })}.${encode({ exp: Math.floor((now + expiresInMs) / 1000), sub: "person" })}.signature`;
}

describe("pageAddressFrom", () => {
  test("reads the slug and the page's path, decoded", () => {
    expect(pageAddressFrom("/p/@Nora/projects/trip%20plan/plan.page.md")).toEqual({ slug: "nora", path: "projects/trip plan/plan.page.md" });
    expect(pageAddressFrom("/p/%40supa/x.page.md")).toEqual({ slug: "supa", path: "x.page.md" });
  });

  test("answers only a page", () => {
    expect(pageAddressFrom("/p/@nora/notes/plain.md")).toBeNull();
    expect(pageAddressFrom("/note/@nora/x.page.md")).toBeNull();
  });

  test("refuses a path that climbs out, an encoded slash, or a name that can't be a workspace", () => {
    for (const path of ["/p/@nora/../x.page.md", "/p/@nora/a/./x.page.md", "/p/@nora/a%2Fb.page.md", "/p/nora/x.page.md", "/p/@BAD!/x.page.md", "/p/@nora/%E0%A4%A.page.md"]) {
      expect(pageAddressFrom(path)).toBeNull();
    }
  });
});

describe("appLinkFor", () => {
  test("is the app's own link to the same note, and the app's front door for anything else", () => {
    expect(appLinkFor({ slug: "nora", path: "projects/trip plan/plan.page.md" })).toBe("/note/@nora/projects/trip%20plan/plan.page.md");
    expect(appLinkFor(null)).toBe("/app");
  });
});

describe("convertedNoteLink", () => {
  const address = { slug: "supa", path: "plans/night out.page.md" };

  test("a page converted to a note opens the note in the app, at the name the server answered with", () => {
    expect(convertedNoteLink(address, "plans/night out.md")).toBe("/note/@supa/plans/night%20out.md");
  });

  test("a page read at its own name, or forwarded to another page, is drawn as before", () => {
    expect(convertedNoteLink(address, "plans/night out.page.md")).toBeNull();
    expect(convertedNoteLink(address, "plans/renamed.page.md")).toBeNull();
  });

  test("an answer with no path names nothing", () => {
    expect(convertedNoteLink(address, undefined)).toBeNull();
    expect(convertedNoteLink(address, "")).toBeNull();
    expect(convertedNoteLink(null, "plans/night out.md")).toBeNull();
  });
});

describe("the stored sign-in", () => {
  test("uses the keys the app's sign-in writes for this control plane", () => {
    expect(authKeys("https://example-deployment.convex.cloud")).toEqual({
      jwt: "__convexAuthJWT_httpsexampledeploymentconvexcloud",
      refresh: "__convexAuthRefreshToken_httpsexampledeploymentconvexcloud",
    });
  });

  test("a token about to run out is refreshed, not used", () => {
    const now = Date.UTC(2026, 10, 10, 12);
    expect(tokenLasts(jwt(10 * 60_000, now), 60_000, now)).toBe(true);
    expect(tokenLasts(jwt(30_000, now), 60_000, now)).toBe(false);
    expect(tokenLasts(jwt(-1, now), 60_000, now)).toBe(false);
    expect(tokenLasts("not-a-token", 60_000, now)).toBe(false);
    expect(tokenLasts(null, 60_000, now)).toBe(false);
  });
});

describe("pageTitle", () => {
  test("is the first heading, past the front matter, else the file's name", () => {
    expect(pageTitle("---\nskill: x\n---\n\n# Linq fixes the previews\n\nWords", "a/b.page.md")).toBe("Linq fixes the previews");
    expect(pageTitle("No heading here", "a/trip-plan.page.md")).toBe("trip-plan");
  });
});

describe("callBody", () => {
  // Sabotage: send format "json" and pictures come back as bare strings, which pictureDataUrl refuses; this fails.
  test("asks for the encoding pictures come back in as { $bytes }", () => {
    expect(JSON.parse(callBody("functions/files:readNoteImage", { leaf: "a.png" }))).toEqual({
      path: "functions/files:readNoteImage",
      args: { leaf: "a.png" },
      format: "convex_encoded_json",
    });
  });
});

describe("pictureDataUrl", () => {
  test("turns the control plane's bytes into a picture, and nothing else", () => {
    expect(pictureDataUrl({ bytes: { $bytes: "AAAA" }, contentType: "image/png" })).toBe("data:image/png;base64,AAAA");
    expect(pictureDataUrl({ bytes: { $bytes: "AAAA" }, contentType: "text/html" })).toBeNull();
    expect(pictureDataUrl({ bytes: "AAAA", contentType: "image/png" })).toBeNull();
    expect(pictureDataUrl(null)).toBeNull();
  });
});
