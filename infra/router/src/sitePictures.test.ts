/**
 * A page's pictures at their own addresses. What is checked here: the browser
 * gets a page without its pictures' bytes and each picture from its address;
 * the address answers only for a picture the anonymous page carries right now,
 * on its own site; and an app that does not ask for this gets what it always did.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "./index";

const ENV = { EXPO_ORIGIN: "https://context.expo.app", CONVEX_ORIGIN: "https://example-deployment.convex.site" };
const CTX = {
  waitUntil: (promise: Promise<unknown>) => void promise,
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

const bytes = (fill: number) => new Uint8Array(9_000).fill(fill);
const inline = (type: string, fill: number) => `data:image/${type};base64,${btoa(String.fromCharCode(...bytes(fill)))}`;
const PHOTO = inline("webp", 7);
const PASTED = inline("jpeg", 9);
const ICON = "data:image/png;base64,iVBORw0KGgo=";

const PAGE = {
  kind: "page",
  siteName: "Acme",
  routePath: "/it's here",
  audience: "public",
  title: "Home",
  description: null,
  markdown: "![[paste-0123456789abcdef.jpg]]",
  navigation: [],
  emoji: { wave: ICON },
  images: { "paste-0123456789abcdef.jpg": PASTED },
  design: {
    frame: `<img src="${ICON}">{ content }`,
    template: `{ each s in page.sections }<img src="${PHOTO}">{ end }`,
    css: `.ctx-site .a { background: url("${PHOTO}"); }`,
    fonts: [],
  },
};
const ASK = "https://context.lc/_site/page?handle=acme&path=%2Fit%27s%20here";

let revision: string | null;
let answers: Record<string, () => Response>;
let pageReads: number;
let stored: Map<string, Response>;

beforeEach(() => {
  revision = "4:rel_1:scanned";
  answers = { acme: () => Response.json({ revision, cacheable: true, address: PAGE }) };
  pageReads = 0;
  stored = new Map();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: Request | string, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      if (url.pathname === "/site/revision") return Response.json({ revision });
      if (url.pathname === "/domain/resolve") return Response.json({ handle: "other", homeSlug: null });
      if (url.pathname === "/site/page") {
        pageReads += 1;
        const { handle } = JSON.parse(String(init?.body)) as { handle: string };
        const gone = () => Response.json({ revision, cacheable: false, address: { kind: "unavailable", siteName: null, navigation: [] } });
        return (answers[handle] ?? gone)();
      }
      return new Response("<html></html>", { headers: { "Content-Type": "text/html" } });
    }),
  );
  vi.stubGlobal("caches", {
    default: {
      match: async (request: Request) => stored.get(request.url)?.clone(),
      put: async (request: Request, response: Response) => void stored.set(request.url, response),
      delete: async (request: Request) => stored.delete(request.url),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const visit = (url: string, method = "GET") => worker.fetch(new Request(url, { method }), ENV as never, CTX);
async function linkedPage() {
  const page = (await (await visit(`${ASK}&pictures=linked`)).json()) as typeof PAGE;
  const photo = /src="([^"]+)"/.exec(page.design.template)![1]!;
  return { page, photo: `https://context.lc${photo}`, pasted: `https://context.lc${page.images["paste-0123456789abcdef.jpg"]}` };
}

describe("a page's pictures at their own addresses", () => {
  it("leaves the bytes out of the page and serves them from the address", async () => {
    const { page, photo, pasted } = await linkedPage();
    expect(JSON.stringify(page)).not.toContain(PHOTO.slice(0, 200));
    expect(JSON.stringify(page)).not.toContain(PASTED.slice(0, 200));
    expect(photo).toMatch(/\/_site\/picture\/acme\/[0-9a-f]{64}\.webp\?path=%2Fit%27s%20here$/);
    expect(page.design.css).toContain(`url("${new URL(photo).pathname}`);

    const got = await visit(photo);
    expect(got.status).toBe(200);
    expect(got.headers.get("Content-Type")).toBe("image/webp");
    expect(got.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(bytes(7));
    const second = await visit(pasted);
    expect(second.headers.get("Content-Type")).toBe("image/jpeg");
    expect(new Uint8Array(await second.arrayBuffer())).toEqual(bytes(9));
    expect(pageReads).toBe(1);
    // Kept when the page was answered, so no picture reads the page's whole answer again.
    expect([...stored.keys()].filter((key) => key.startsWith("https://site-picture.invalid/"))).toHaveLength(2);
    // And again from the picture's own kept copy.
    expect(new Uint8Array(await (await visit(photo)).arrayBuffer())).toEqual(bytes(7));
  });

  it("stops answering for a picture as soon as its page is made again without it", async () => {
    const { photo, pasted } = await linkedPage();
    await visit(photo);
    await visit(pasted);
    answers.acme = () => Response.json({ revision, cacheable: true, address: { ...PAGE, images: {} } });
    for (const key of [...stored.keys()]) if (key.startsWith("https://site-page.invalid/")) stored.delete(key);
    expect((await visit(pasted)).status).toBe(404);
    expect((await visit(photo)).status).toBe(200);
    expect((await visit(pasted)).status).toBe(404);
  });

  it("serves even a tiny page favicon at its own address", async () => {
    const address = { ...PAGE, favicon: "icon.png", images: { "icon.png": ICON } };
    answers.acme = () => Response.json({ revision, cacheable: true, address });
    const page = await (await visit(`${ASK}&pictures=linked`)).json() as typeof address;
    const url = page.images["icon.png"];
    expect(url).toMatch(/^\/_site\/picture\/acme\/[a-f0-9]{64}\.png/);
    const icon = await visit(`https://context.lc${url}`);
    expect(icon.headers.get("Content-Type")).toBe("image/png");
    expect(btoa(String.fromCharCode(...new Uint8Array(await icon.arrayBuffer())))).toBe(ICON.split(",")[1]);
  });

  it("keeps emoji and tiny pictures in the page", async () => {
    const { page } = await linkedPage();
    expect(page.emoji.wave).toBe(ICON);
    expect(page.design.frame).toContain(ICON);
  });

  it("serves a page whose pictures come to the most Convex sends, a design's included", async () => {
    answers.acme = () => Response.json({ revision, cacheable: true, address: { ...PAGE, images: { "big.png": `data:image/png;base64,${"A".repeat(15_400_000)}` } } });
    const answer = await visit(`${ASK}&pictures=linked`);
    expect(answer.status).toBe(200);
    expect(((await answer.json()) as typeof PAGE).images).toEqual({ "big.png": expect.stringMatching(/^\/_site\/picture\/acme\//) });
  });

  it("gives an app that does not ask, and an answer that is not kept, the pictures inline", async () => {
    expect(await (await visit(ASK)).json()).toEqual(PAGE);
    revision = "5:rel_1:scanned:pending";
    answers.acme = () => Response.json({ revision, cacheable: false, address: PAGE });
    expect(await (await visit(`${ASK}&pictures=linked`)).json()).toEqual(PAGE);
  });
});

describe("only what the page publishes", () => {
  it("answers nothing for a picture the page does not carry", async () => {
    const { photo } = await linkedPage();
    expect((await visit(photo.replace(/[0-9a-f]{64}/, "0".repeat(64)))).status).toBe(404);
    expect((await visit(photo.replace("/acme/", "/other/"))).status).toBe(404);
    expect((await visit(photo.replace(/\?.*/, ""))).status).toBe(404);
  });

  it("stops answering once a restriction takes the page or the picture away", async () => {
    const { photo } = await linkedPage();
    expect((await visit(photo)).status).toBe(200);
    revision = "5:rel_1:scanned";
    for (const address of [
      { kind: "authentication_required", siteName: "Acme", navigation: [], signInPath: "/login" },
      { ...PAGE, design: undefined },
    ]) {
      answers.acme = () => Response.json({ revision, cacheable: false, address });
      expect((await visit(photo)).status).toBe(404);
    }
  });

  it("serves a customer's domain its own site's pictures and nobody else's", async () => {
    const { photo } = await linkedPage();
    expect((await visit(photo.replace("https://context.lc", "https://docs.other.com"))).status).toBe(404);
  });

  it("refuses other names and methods without asking for a page", async () => {
    const hash = "0".repeat(64);
    for (const path of [
      `/_site/picture/acme/${hash}.svg?path=%2F`,
      `/_site/picture/acme/paste-1.png?path=%2F`,
      `/_site/picture/acme/${hash}.png?path=about`,
      `/_site/picture/acme/${hash}.png?path=%2F%0Aevil`,
    ]) {
      expect((await visit(`https://context.lc${path}`)).status).toBe(404);
    }
    expect((await visit(`https://context.lc/_site/picture/acme/${hash}.png?path=%2F`, "POST")).status).toBe(405);
    expect(pageReads).toBe(0);
  });
});
