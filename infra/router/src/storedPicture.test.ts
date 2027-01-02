/**
 * A page's stored pictures, which Convex's answer names and does not carry:
 * each is read through the gateway when its address is asked for, only while
 * the page shows it, and through Convex where the gateway cannot say.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sitePictureAddress } from "@context/shared/src/sitePictureAddress";
import worker from "./index";

const LEAF = "paste-0123456789abcdef.jpg";
const BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const PAGE = { kind: "page", siteName: "Acme", routePath: "/brief", audience: "public", title: "Brief", description: null, markdown: `![[${LEAF}]]`, navigation: [] };

let revision: string;
let address: Record<string, unknown>;
let inlineAddress: Record<string, unknown> | null;
let cacheable: boolean;
let stored: Map<string, Response>;
let gatewayAsks: unknown[];
let convexAsks: Record<string, unknown>[];
let gatewayAnswer: () => Response | Promise<Response>;
let convexPicture: () => Response;
let waiting: Promise<unknown>[];
let picture: string;

const GATEWAY = { fetch: async (_url: string, init: RequestInit) => (gatewayAsks.push(JSON.parse(String(init.body))), await gatewayAnswer()) };
const CTX = { waitUntil: (promise: Promise<unknown>) => void waiting.push(promise), passThroughOnException: () => {} } as unknown as ExecutionContext;
const jpeg = () => new Response(BYTES, { headers: { "Content-Type": "image/jpeg" } });
const octets = () => new Response(BYTES, { headers: { "Content-Type": "application/octet-stream" } });
const none = () => new Response(null, { status: 404, headers: { "Site-Picture": "none" } });

beforeEach(async () => {
  picture = (await sitePictureAddress("acme", LEAF, "/brief"))!;
  revision = "4:rel_1:scanned";
  [inlineAddress, cacheable] = [null, true];
  address = { ...PAGE, images: { [LEAF]: picture } };
  [stored, gatewayAsks, convexAsks, waiting] = [new Map(), [], [], []];
  gatewayAnswer = jpeg;
  convexPicture = () => new Response(null, { status: 404 });
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.pathname === "/site/revision") return Response.json({ revision });
    if (url.pathname === "/domain/resolve") return Response.json({ handle: "other", homeSlug: null });
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    convexAsks.push(body);
    return body.picture === undefined ? Response.json({ revision, cacheable, address: body.pictures === undefined ? (inlineAddress ?? address) : address }) : convexPicture();
  }));
  vi.stubGlobal("caches", { default: {
    match: async (request: Request) => stored.get(request.url)?.clone(),
    put: async (request: Request, response: Response) => void stored.set(request.url, response),
    delete: async (request: Request) => stored.delete(request.url),
  } });
});
afterEach(() => vi.unstubAllGlobals());

async function visit(path: string, { gateway = true, host = "context.lc" } = {}) {
  const env = { EXPO_ORIGIN: "https://context.expo.app", CONVEX_ORIGIN: "https://example-deployment.convex.site", ...(gateway ? { GATEWAY } : {}) };
  const response = await worker.fetch(new Request(`https://${host}${path}`), env as never, CTX);
  const bytes = new Uint8Array(await response.arrayBuffer());
  await Promise.all(waiting.splice(0));
  return { status: response.status, type: response.headers.get("Content-Type"), bytes };
}
const pictureAsks = () => convexAsks.filter((ask) => ask.picture !== undefined);
const forget = (part: string) => { for (const key of [...stored.keys()]) if (key.includes(part)) stored.delete(key); };

describe("a page's stored picture", () => {
  it("is read through the gateway once, and never asked of Convex", async () => {
    const got = await visit(picture);
    expect([got.status, got.type, got.bytes]).toEqual([200, "image/jpeg", BYTES]);
    expect(gatewayAsks).toEqual([{ handle: "acme", routePath: "/brief", leaf: LEAF, legacySlug: "brief" }]);
    expect((await visit(picture)).bytes).toEqual(BYTES);
    expect(gatewayAsks).toHaveLength(1);
    expect(pictureAsks()).toEqual([]);
    expect(convexAsks[0]).toMatchObject({ pictures: "linked" });
  });

  it("is read through Convex where there is no gateway, it fails, or it does not know the question", async () => {
    convexPicture = octets;
    expect((await visit(picture, { gateway: false })).bytes).toEqual(BYTES);
    for (const answer of [() => new Response(null, { status: 503 }), () => new Response("Not found", { status: 404 }), () => Promise.reject(new Error("down"))]) {
      forget("site-picture.invalid");
      gatewayAnswer = answer;
      expect((await visit(picture)).bytes).toEqual(BYTES);
    }
    expect(pictureAsks()).toHaveLength(4);
    // A Convex from before this answers the page itself: never kept as a picture.
    forget("site-picture.invalid");
    convexPicture = () => Response.json({ revision, cacheable: true, address });
    expect((await visit(picture)).status).toBe(503);
    expect([...stored.keys()].some((key) => key.includes("site-picture.invalid"))).toBe(false);
  });

  it("keeps its copy through an outage", async () => {
    await visit(picture);
    gatewayAnswer = () => new Response(null, { status: 503 });
    convexPicture = () => new Response(null, { status: 503 });
    forget("v2-looked");
    expect((await visit(picture)).bytes).toEqual(BYTES);
    expect((await visit(picture)).bytes).toEqual(BYTES);
  });

  it("travels inside a page that may not be kept, which would otherwise be made again for each", async () => {
    cacheable = false;
    const inline = `data:image/jpeg;base64,${btoa(String.fromCharCode(...BYTES))}`;
    inlineAddress = { ...PAGE, images: { [LEAF]: inline } };
    const got = JSON.parse(new TextDecoder().decode((await visit("/_site/page?handle=acme&path=%2Fbrief&pictures=linked")).bytes)) as { images: Record<string, string> };
    expect(got.images[LEAF]).toBe(inline);
    // An address given out before, or to a signed-in visitor's app, still opens.
    expect((await visit(picture)).bytes).toEqual(BYTES);
  });

  it("is nothing when the gateway says it is not there, and an outage is not kept as that", async () => {
    gatewayAnswer = none;
    expect((await visit(picture)).status).toBe(404);
    expect(pictureAsks()).toEqual([]);
    gatewayAnswer = () => new Response(null, { status: 503 });
    convexPicture = () => new Response(null, { status: 500 });
    expect((await visit(picture)).status).toBe(503);
    gatewayAnswer = jpeg;
    expect((await visit(picture)).status).toBe(200);
  });

  it("is looked for again behind a later visit, so a deleted one goes", async () => {
    await visit(picture);
    gatewayAnswer = none;
    forget("v2-looked");
    expect((await visit(picture)).status).toBe(200);
    expect((await visit(picture)).status).toBe(404);
  });

  it("stops with its page: taken back, made members-only, or published without it", async () => {
    await visit(picture);
    const before = gatewayAsks.length;
    for (const [at, next] of [
      { kind: "unavailable", siteName: null, navigation: [] },
      { ...PAGE, audience: "members", images: { [LEAF]: picture } },
      { ...PAGE, images: {} },
    ].entries()) {
      revision = `${5 + at}:rel_2:scanned`;
      address = next;
      expect((await visit(picture)).status).toBe(404);
    }
    expect(gatewayAsks).toHaveLength(before);
  });

  it("opens from no other name, site or domain", async () => {
    expect((await visit(picture.replace(/[0-9a-f]{64}/, "0".repeat(64)))).status).toBe(404);
    expect((await visit(picture.replace("/acme/", "/other/"))).status).toBe(404);
    expect((await visit(picture, { host: "docs.other.com" })).status).toBe(404);
    expect(gatewayAsks).toEqual([]);
  });

  it("is named, not carried, in a page of any number of them; an app that reads no addresses is asked for apart", async () => {
    const many = Array.from({ length: 120 }, (_, at) => `paste-${String(at).padStart(16, "0")}.jpg`);
    address = { ...PAGE, images: Object.fromEntries(await Promise.all(many.map(async (leaf) => [leaf, await sitePictureAddress("acme", leaf, "/brief")]))) };
    const html = new TextDecoder().decode((await visit("/_site/page?handle=acme&path=%2Fbrief&pictures=linked")).bytes);
    expect(Object.keys((JSON.parse(html) as typeof PAGE & { images: object }).images)).toHaveLength(120);
    await visit("/_site/page?handle=acme&path=%2Fbrief");
    expect(convexAsks.map(({ pictures }) => pictures)).toEqual(["linked", undefined]);
  });
});
