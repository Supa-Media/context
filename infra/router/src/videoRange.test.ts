/**
 * The homepage's clip has to play in Safari, which asks for it in pieces.
 *
 * Sabotage record (applied, suite run, named tests observed failing, reverted):
 *  1. `withVideoRange` not called in `index.ts` →
 *     "answers a piece of the clip" (status 200), "refuses a piece past the end" and
 *     "answers the whole clip" (no `Accept-Ranges`).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "./index";

const CLIP = Uint8Array.from({ length: 100 }, (_, i) => i);
const CTX = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;

/** The binding as production answers: the whole file, whatever `Range` said. */
const ask = (headers: Record<string, string> = {}, type = "video/mp4") => {
  const ASSETS = { fetch: vi.fn(async () => new Response(CLIP, { headers: { "Content-Type": type, ETag: '"one"' } })) };
  return worker.fetch(new Request("https://context.lc/static/home/together.mp4", { headers }), { ASSETS } as never, CTX);
};

afterEach(() => vi.restoreAllMocks());

describe("the app's clips, a piece at a time", () => {
  it.each([
    ["bytes=0-1", 0, 1],
    ["bytes=90-", 90, 99],
    ["bytes=-10", 90, 99],
    ["bytes=50-5000", 50, 99],
  ])("answers a piece of the clip: %s", async (range, start, end) => {
    const response = await ask({ Range: range });
    expect(response.status).toBe(206);
    expect(response.headers.get("Content-Range")).toBe(`bytes ${start}-${end}/100`);
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([...CLIP.slice(start, end + 1)]);
  });

  it("answers the whole clip, saying pieces may be asked for", async () => {
    for (const headers of [{}, { Range: "bytes=-" }, { Range: "bytes=0-1,4-5" }, { Range: "bytes=0-1", "If-Range": '"older"' }]) {
      const response = await ask(headers as Record<string, string>);
      expect(response.status).toBe(200);
      expect(response.headers.get("Accept-Ranges")).toBe("bytes");
      expect((await response.arrayBuffer()).byteLength).toBe(100);
    }
  });

  it.each(["bytes=100-", "bytes=9-3", "bytes=-0"])("refuses a piece past the end: %s", async (range) => {
    const response = await ask({ Range: range });
    expect(response.status).toBe(416);
    expect(response.headers.get("Content-Range")).toBe("bytes */100");
  });

  it("leaves every other file as it came", async () => {
    const response = await ask({ Range: "bytes=0-1" }, "image/webp");
    expect(response.status).toBe(200);
    expect(response.headers.get("Accept-Ranges")).toBeNull();
  });
});
