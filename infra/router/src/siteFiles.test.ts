/**
 * A published page's PDF at its own address. What is checked here: it is
 * answered only while the anonymous page links this very address, on its own
 * site, and only as a PDF.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "./index";

const ENV = { EXPO_ORIGIN: "https://context.expo.app", CONVEX_ORIGIN: "https://example-deployment.convex.site" };
const CTX = { waitUntil: (promise: Promise<unknown>) => void promise, passThroughOnException: () => {} } as unknown as ExecutionContext;
const LEAF = `file-${"a".repeat(32)}.pdf`;
const PATH = `/_site/file/acme/${LEAF}?path=%2Fbrief`;
const PDF = new TextEncoder().encode("%PDF-1.7 the whole list");

let revision: string;
let address: Record<string, unknown>;
let bytes: () => Response;
let fileAsks: Record<string, unknown>[];
let stored: Map<string, Response>;

beforeEach(() => {
  revision = "4:rel_1:scanned";
  address = { kind: "page", siteName: "Acme", routePath: "/brief", audience: "public", title: "Brief", description: null, navigation: [], markdown: `[list](https://context.lc${PATH})` };
  bytes = () => new Response(PDF);
  fileAsks = [];
  stored = new Map();
  vi.stubGlobal("fetch", vi.fn(async (input: Request | string, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    if (url.pathname === "/site/revision") return Response.json({ revision });
    if (url.pathname === "/domain/resolve") return Response.json({ handle: "other", homeSlug: null });
    if (url.pathname === "/site/page") {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (body.file === undefined) return Response.json({ revision, cacheable: true, address });
      fileAsks.push(body);
      return bytes();
    }
    return new Response("<html></html>", { headers: { "Content-Type": "text/html" } });
  }));
  vi.stubGlobal("caches", { default: {
    match: async (request: Request) => stored.get(request.url)?.clone(),
    put: async (request: Request, response: Response) => void stored.set(request.url, response),
    delete: async (request: Request) => stored.delete(request.url),
  } });
});
afterEach(() => vi.unstubAllGlobals());

const visit = (path: string, method = "GET", host = "context.lc") => worker.fetch(new Request(`https://${host}${path}`, { method }), ENV as never, CTX);

describe("a page's PDF", () => {
  it("opens in the browser as a PDF, and is read once", async () => {
    for (let round = 0; round < 2; round += 1) {
      const got = await visit(PATH);
      expect(got.status).toBe(200);
      expect(got.headers.get("Content-Type")).toBe("application/pdf");
      expect(got.headers.get("Content-Disposition")).toBe("inline");
      expect(got.headers.get("X-Content-Type-Options")).toBe("nosniff");
      // Or the app's service worker (`apps/mobile/public/sw.js`) keeps the PDF as the app's offline shell.
      expect(got.headers.get("Vary")).toBe("*");
      expect(new Uint8Array(await got.arrayBuffer())).toEqual(PDF);
    }
    expect(fileAsks).toEqual([{ handle: "acme", routePath: "/brief", legacySlug: "brief", file: LEAF }]);
  });

  it("stops as soon as the page no longer links it, the kept copy too", async () => {
    await visit(PATH);
    address = { ...address, markdown: "nothing here" };
    revision = "5:rel_2:scanned";
    expect((await visit(PATH)).status).toBe(404);
    expect(fileAsks).toHaveLength(1);
  });

  it("is refused without asking for the file when the page doesn't publish it", async () => {
    const kept = address;
    for (const other of [
      { ...kept, markdown: LEAF }, // named, not linked
      { ...kept, markdown: `https://context.lc${PATH.replace("acme", "other")}` },
      { ...kept, audience: "members" },
      { kind: "authentication_required", siteName: "Acme", navigation: [], signInPath: "/x" },
    ]) {
      stored.clear();
      address = other;
      expect((await visit(PATH)).status).toBe(404);
    }
    expect(fileAsks).toEqual([]);
  });

  it("refuses other names, other methods and another site's file on a customer's domain", async () => {
    expect((await visit("/_site/file/acme/paste-0123456789abcdef.png?path=%2Fbrief")).status).toBe(404);
    expect((await visit(`/_site/file/acme/${LEAF}`)).status).toBe(404);
    expect((await visit(PATH, "POST")).status).toBe(405);
    expect((await visit(PATH, "GET", "www.example.com")).status).toBe(404);
    expect(fileAsks).toEqual([]);
  });

  it("serves nothing that isn't a PDF, and keeps no failure", async () => {
    bytes = () => new Response("<script>alert(1)</script>");
    expect((await visit(PATH)).status).toBe(404);
    bytes = () => new Response(null, { status: 500 });
    expect((await visit(PATH)).status).toBe(503);
    bytes = () => new Response(PDF);
    expect((await visit(PATH)).status).toBe(200);
  });
});
