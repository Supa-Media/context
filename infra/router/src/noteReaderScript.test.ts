/**
 * The note reader's pure parts (`apps/mobile/public/note-reader.js`): the
 * address it reads, the session key it looks for, the gateway answer it
 * accepts, and the Markdown it draws, which must never let a note's HTML or a
 * script address through.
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
  markdownToHtml(markdown: string): string;
  titleFor(path: string): string;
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

describe("the Markdown", () => {
  const html = (md: string) => reader.markdownToHtml(md);

  it("draws headings, lists, quotes, fences and inline marks", () => {
    expect(html("# Title\n\nA **bold** and *soft* `x`.")).toBe("<h1>Title</h1>\n<p>A <strong>bold</strong> and <em>soft</em> <code>x</code>.</p>");
    expect(html("- one\n- [x] two")).toBe('<ul><li>one</li><li class="nr-task"><span class="nr-box">\u2611</span> two</li></ul>');
    expect(html("1. a\n2. b")).toBe("<ol><li>a</li><li>b</li></ol>");
    expect(html("> quoted")).toBe("<blockquote><p>quoted</p></blockquote>");
    expect(html("```\n<b>x</b>\n```")).toBe("<pre><code>&lt;b&gt;x&lt;/b&gt;</code></pre>");
    expect(html("[[folder/note|Shown]]")).toBe('<p><span class="nr-wiki">Shown</span></p>');
  });

  it("leaves the front matter out", () => {
    expect(html("---\nvisibility: team\n---\n# A")).toBe("<h1>A</h1>");
  });

  it("escapes every piece of HTML a note holds", () => {
    const out = html('<script>alert(1)</script>\n\n<img src=x onerror="alert(1)">\n\n# <b>t</b>\n\n- <i>x</i>');
    expect(out).not.toMatch(/<script|<img|<b>|<i>/);
    expect(out).toContain("&lt;script&gt;");
    expect(out).toContain("&quot;alert(1)&quot;");
  });

  it("lets only http, mailto and relative links through, with rel=noopener", () => {
    expect(html("[a](https://example.test/x_y_z)")).toBe('<p><a href="https://example.test/x_y_z" rel="noopener noreferrer" target="_blank">a</a></p>');
    expect(html("[a](other.md)")).toContain('href="other.md"');
    for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", "vbscript:x", "//evil.test/x", "\u0001javascript:alert(1)"]) {
      const out = html(`[click](${bad})`);
      expect(out).not.toContain("<a");
      expect(out).not.toContain("href");
      expect(out.startsWith("<p>click")).toBe(true);
    }
  });

  it("cannot break out of a link's attribute", () => {
    const out = html('[x](https://example.test/"onmouseover="alert(1))');
    expect(out).not.toMatch(/"onmouseover="/);
    expect(html('[<img src=x>](https://example.test)')).toContain("&lt;img src=x&gt;");
  });

  it("titles a note by its file name", () => {
    expect(reader.titleFor("1-projects/Plan.md")).toBe("Plan");
  });
});

describe("refresh token key", () => {
  it("sits beside the JWT under @convex-dev/auth's name, and the lock is that name unsuffixed", () => {
    expect(reader.refreshKey("https://deployment.example.test")).toBe("__convexAuthRefreshToken_httpsdeploymentexampletest");
    expect(reader.REFRESH_LOCK).toBe("__convexAuthRefreshToken");
  });
});
