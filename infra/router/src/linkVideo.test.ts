/** What a context.lc link previews with: a short loop, and its first frame for apps that play no video. */
import { describe, expect, it } from "vitest";
import worker from "./index";
import { injectHomeHead } from "./homeSite";
import still from "./og-less-chaos.png";
import video from "./og-less-chaos.mp4";

const CTX = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
/** The User-Agent Messages asks for a preview with. */
const MESSAGES = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0";
const get = (path: string, headers: Record<string, string> = {}) =>
  worker.fetch(new Request(`https://context.lc${path}`, { headers: { "User-Agent": MESSAGES, ...headers } }), {} as never, CTX);
const VIDEO = "https://context.lc/og/less-chaos.mp4";
const expectTags = (html: string) => {
  const tag = (name: string) => new RegExp(`<meta property="${name}" content="([^"]+)">`).exec(html)?.[1];
  expect(tag("og:image")).toBe("https://context.lc/og/less-chaos.png");
  expect(tag("og:video")).toBe(VIDEO);
  expect(tag("og:video:secure_url")).toBe(VIDEO);
  expect(tag("og:video:type")).toBe("video/mp4");
};

describe("the link preview's loop", () => {
  it.each(["/", "/guides", "/mcp"])("is named, with its still, on %s", async (path) => {
    expectTags(await (await get(path)).text());
  });

  it("is named on the homepage a browser gets too", () => {
    expectTags(injectHomeHead("<html><head><title>x</title></head></html>"));
  });

  it("is never on a link that may be private", async () => {
    expect(await (await get("/console/someone/note.md")).text()).not.toContain("og:video");
  });

  it("is served whole, and its still beside it", async () => {
    const clip = await get("/og/less-chaos.mp4");
    expect(clip.status).toBe(200);
    expect(clip.headers.get("Content-Type")).toBe("video/mp4");
    expect(clip.headers.get("Accept-Ranges")).toBe("bytes");
    expect((await clip.arrayBuffer()).byteLength).toBe(video.byteLength);
    const picture = await get("/og/less-chaos.png");
    expect(picture.headers.get("Content-Type")).toBe("image/png");
    expect((await picture.arrayBuffer()).byteLength).toBe(still.byteLength);
  });

  it("is served in pieces, as Apple's players ask for it", async () => {
    const piece = await get("/og/less-chaos.mp4", { Range: "bytes=0-1" });
    expect(piece.status).toBe(206);
    expect(piece.headers.get("Content-Range")).toBe(`bytes 0-1/${video.byteLength}`);
    expect((await piece.arrayBuffer()).byteLength).toBe(2);
  });

  it("is light, starts before it is all in, and its still is 1200 by 630", () => {
    const text = new TextDecoder("latin1").decode(video);
    expect(text.slice(4, 8)).toBe("ftyp");
    expect(text.indexOf("moov")).toBeLessThan(text.indexOf("mdat"));
    expect(video.byteLength).toBeLessThan(700_000);
    const header = new DataView(still);
    expect([header.getUint32(16), header.getUint32(20)]).toEqual([1200, 630]);
  });
});
