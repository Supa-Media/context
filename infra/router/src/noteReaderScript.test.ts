/**
 * The note reader's pure parts (`apps/mobile/public/note-reader.js`): the
 * address it reads, the session key it looks for and the gateway answer it
 * accepts. What it draws is `noteReaderText.test.ts` and the app's
 * `noteReaderPage.test.ts`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SOURCE = readFileSync(join(__dirname, "..", "..", "..", "apps", "mobile", "public", "note-reader.js"), "utf8");

interface ReaderApi {
  parseAddress(slug: string | null, path: string | null): { slug: string; path: string } | null;
  jwtKey(convexUrl: string): string;
  refreshKey(convexUrl: string): string;
  REFRESH_LOCK: string;
  usableJwt(jwt: unknown, nowMs: number, marginMs?: number): string | null;
  noteReadUrl(mcpEndpoint: string, slug: string | null): string | null;
  readNoteAnswer(body: unknown): Record<string, unknown> | null;
}

function load(): ReaderApi {
  const module = { exports: {} as ReaderApi };
  new Function("module", SOURCE)(module);
  return module.exports;
}

const reader = load();

function jwt(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "RS256" })}.${part(claims)}.signature`;
}

describe("the address", () => {
  it("takes the note the router named on the element", () => {
    expect(reader.parseAddress("@alpha-preview", "1-projects/a.md")).toEqual({ slug: "alpha-preview", path: "1-projects/a.md" });
    expect(reader.parseAddress("supa", "1-projects/My Note.md")).toEqual({ slug: "supa", path: "1-projects/My Note.md" });
  });

  it("refuses an attribute that is missing or names no safe path", () => {
    expect(reader.parseAddress(null, "a.md")).toBeNull();
    expect(reader.parseAddress("alpha-preview", null)).toBeNull();
    expect(reader.parseAddress("alpha-preview", "")).toBeNull();
    expect(reader.parseAddress("alpha-preview", "../x.md")).toBeNull();
    expect(reader.parseAddress("alpha-preview", "/x.md")).toBeNull();
    expect(reader.parseAddress("alpha-preview", ".context/x.md")).toBeNull();
    expect(reader.parseAddress("alpha-preview", "a\\b.md")).toBeNull();
    expect(reader.parseAddress("Bad_Slug", "x.md")).toBeNull();
  });
});

describe("the session", () => {
  it("is looked for under @convex-dev/auth's key for the Convex URL", () => {
    expect(reader.jwtKey("https://example-deployment.convex.cloud")).toBe("__convexAuthJWT_httpsexampledeploymentconvexcloud");
  });

  it("is used only while it has time left", () => {
    const now = 1_800_000_000_000;
    const live = jwt({ exp: now / 1000 + 600 });
    expect(reader.usableJwt(live, now, 30_000)).toBe(live);
    expect(reader.usableJwt(jwt({ exp: now / 1000 + 10 }), now, 30_000)).toBeNull();
    expect(reader.usableJwt(jwt({ sub: "x" }), now)).toBeNull();
    expect(reader.usableJwt("not-a-jwt", now)).toBeNull();
    expect(reader.usableJwt(null, now)).toBeNull();
  });
});

describe("the gateway read", () => {
  it("is addressed as the app addresses it", () => {
    expect(reader.noteReadUrl("https://mcp.example.test/mcp", "alpha-preview")).toBe("https://mcp.example.test/@alpha-preview/files/read");
    expect(reader.noteReadUrl("https://mcp.example.test/mcp", null)).toBe("https://mcp.example.test/files/read");
    expect(reader.noteReadUrl("javascript:alert(1)", "alpha-preview")).toBeNull();
    expect(reader.noteReadUrl("", "alpha-preview")).toBeNull();
  });

  const answer = {
    kind: "file",
    path: "a.md",
    text: "# A",
    etag: "e1",
    rawEtag: "r1",
    visibility: "team",
    inherited: "team",
    exception: false,
    readOnly: false,
    encrypted: false,
    extra: "dropped",
  };

  it("is parsed by the app's rules, fields by name", () => {
    expect(reader.readNoteAnswer(answer)).toEqual({
      kind: "file",
      path: "a.md",
      text: "# A",
      etag: "e1",
      rawEtag: "r1",
      visibility: "team",
      inherited: "team",
      exception: false,
      readOnly: false,
      encrypted: false,
    });
    expect(reader.readNoteAnswer({ ...answer, encrypted: true })?.readOnly).toBe(true);
  });

  it("refuses a body this build cannot read", () => {
    expect(reader.readNoteAnswer(null)).toBeNull();
    expect(reader.readNoteAnswer({ ...answer, etag: "" })).toBeNull();
    expect(reader.readNoteAnswer({ ...answer, kind: "folder" })).toBeNull();
    expect(reader.readNoteAnswer({ ...answer, encrypted: "no" })).toBeNull();
    expect(reader.readNoteAnswer({ ...answer, visibility: 1 })).toBeNull();
  });
});

describe("refresh token key", () => {
  it("sits beside the JWT under @convex-dev/auth's name, and the lock is that name unsuffixed", () => {
    expect(reader.refreshKey("https://deployment.example.test")).toBe("__convexAuthRefreshToken_httpsdeploymentexampletest");
    expect(reader.REFRESH_LOCK).toBe("__convexAuthRefreshToken");
  });
});
