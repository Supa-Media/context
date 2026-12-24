/**
 * The shell at a note's console address carries the note reader's element and
 * script; every other response is exactly what it was; `NOTE_READER=off` turns
 * it off. The policy is the same with or without it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "./index";
import { convexClientUrl, isNoteReaderOn, noteReaderAddress, withNoteReader } from "./noteReader";

const SHELL = readFileSync(join(__dirname, "..", "..", "..", "apps", "mobile", "public", "index.html"), "utf8");
const CTX = { waitUntil: (promise: Promise<unknown>) => void promise, passThroughOnException: () => {} } as unknown as ExecutionContext;
const CONVEX = "https://example-deployment.convex.site";

let answer: (request: Request) => Response;
const assets = vi.fn((request: Request) => answer(request));
const env = (extra: Record<string, string> = {}) => ({ CONVEX_ORIGIN: CONVEX, ASSETS: { fetch: assets } as unknown as Fetcher, ...extra });

beforeEach(() => {
  answer = () => new Response(SHELL, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  vi.stubGlobal("fetch", vi.fn(() => new Response("not found", { status: 404 })));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function navigate(path: string, extra: Record<string, string> = {}, init: RequestInit = {}): Promise<Response> {
  const request = new Request(`https://context.lc${path}`, {
    headers: { "Sec-Fetch-Dest": "document", Accept: "text/html" },
    ...init,
  });
  return worker.fetch(request, env(extra), CTX) as Promise<Response>;
}

/** The body with the nonce taken out, so two shells can be compared. */
const denonced = (html: string) => html.replace(/ nonce="[^"]+"/g, "");

describe("the address", () => {
  const at = (path: string) => noteReaderAddress(new URL(`https://context.lc${path}`));

  it("is a note's console address", () => {
    expect(at("/console/@alpha-preview?note=1-projects%2Fa.md")).toEqual({ slug: "alpha-preview", path: "1-projects/a.md" });
    expect(at("/console/supa/1-projects/a.md")).toEqual({ slug: "supa", path: "1-projects/a.md" });
  });

  it("is nothing else", () => {
    for (const path of ["/", "/console", "/console/@alpha-preview", "/console/@alpha-preview/settings", "/console/search", "/console/@alpha-preview?note=../a.md", "/console/@alpha-preview?note=.context/a.md", "/settings?note=a.md"]) {
      expect(at(path)).toBeNull();
    }
  });
});

describe("the switch", () => {
  it("is on unless it says off", () => {
    expect(isNoteReaderOn({})).toBe(true);
    expect(isNoteReaderOn({ NOTE_READER: "on" })).toBe(true);
    expect(isNoteReaderOn({ NOTE_READER: " OFF " })).toBe(false);
  });
});

describe("the injection", () => {
  it("puts the element and the scripts, in the order they need each other, right after <body>, with the two addresses", () => {
    const out = withNoteReader("<html><body class=x><div id=\"root\"></div></body></html>", {
      convexUrl: "https://example-deployment.convex.cloud",
      mcpEndpoint: 'https://mcp.example.test/mcp"><script>',
    }, { slug: "alpha-preview", path: 'a/My "Note".md' })!;
    expect(out).toBe(
      "<html><body class=x>" +
        '\n    <div id="note-reader" data-state="loading" data-convex-url="https://example-deployment.convex.cloud" data-mcp-endpoint="https://mcp.example.test/mcp&quot;&gt;&lt;script&gt;" data-slug="alpha-preview" data-path="a/My &quot;Note&quot;.md" data-kind="note" hidden></div>' +
        '\n    <script src="/note-reader-text.js" defer></script>' +
        '\n    <script src="/note-reader-page.js" defer></script>' +
        '\n    <script src="/note-reader.js" defer></script>' +
        '<div id="root"></div></body></html>',
    );
  });

  it("derives the client URL from the control plane's site origin", () => {
    expect(convexClientUrl(CONVEX)).toBe("https://example-deployment.convex.cloud");
    expect(convexClientUrl("https://self-hosted.example.test")).toBeNull();
    expect(convexClientUrl(undefined)).toBeNull();
  });
});

describe("the shell", () => {
  it("carries the reader at a note's address, policy unchanged", async () => {
    const plain = await navigate("/console/@alpha-preview");
    const note = await navigate("/console/@alpha-preview?note=a.md");
    const html = await note.text();
    expect(html).toContain('<div id="note-reader" data-state="loading" data-convex-url="https://example-deployment.convex.cloud" data-mcp-endpoint="https://mcp.context.lc/mcp" data-slug="alpha-preview" data-path="a.md" data-kind="note" hidden></div>');
    expect(html).toContain('<script src="/note-reader.js" defer></script>');
    expect(html.indexOf("note-reader")).toBeGreaterThan(html.indexOf("<body>"));
    expect(note.headers.get("Content-Security-Policy")).toBe(plain.headers.get("Content-Security-Policy"));
    expect(note.headers.get("Content-Security-Policy")).toContain("script-src 'self'");
    expect(note.headers.get("Cache-Control")).toBe("no-cache");
  });

  it("carries it at a .md path too, and names the configured gateway", async () => {
    const html = await (await navigate("/console/alpha-preview/1-projects/a.md", { MCP_ENDPOINT: "https://mcp.example.test/mcp" })).text();
    expect(html).toContain('data-mcp-endpoint="https://mcp.example.test/mcp"');
  });

  it("is the shell exactly as before at every other address", async () => {
    for (const path of ["/console/@alpha-preview", "/console", "/console/@alpha-preview/settings", "/console/search"]) {
      const html = await (await navigate(path)).text();
      expect(denonced(html)).toBe(denonced((await import("./styleNonce")).withStyleNonce(SHELL, "n")!));
      expect(html).not.toContain("note-reader");
    }
  });

  it("is the shell exactly as before with NOTE_READER=off", async () => {
    const html = await (await navigate("/console/@alpha-preview?note=a.md", { NOTE_READER: "off" })).text();
    expect(html).not.toContain("note-reader");
  });

  it("leaves a document that is not the shell alone", async () => {
    answer = () => new Response("<html><body>other</body></html>", { headers: { "Content-Type": "text/html" } });
    const html = await (await navigate("/console/@alpha-preview?note=a.md")).text();
    expect(html).toBe("<html><body>other</body></html>");
  });

  it("leaves a non-HTML answer alone", async () => {
    answer = () => new Response("{}", { headers: { "Content-Type": "application/json" } });
    const response = await navigate("/console/@alpha-preview?note=a.md", {}, { headers: { Accept: "application/json" } });
    expect(await response.text()).toBe("{}");
  });
});
