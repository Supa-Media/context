/**
 * A site chooses its link preview picture with `image:` (`docs/decisions/websites/
 * preview-image.md`): the home page's line covers the
 * site, a page's own wins, and nothing the published text does not name is
 * ever handed out.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { previewImageField, websitePreviewImage } from "@context/shared";
import { imageDimensions } from "../functions/lib/websites/imageDimensions";
import { MAX_PUBLISHED_IMAGE_BYTES } from "../functions/lib/websites/images";
import { analyzeSite } from "../functions/lib/websites/siteCheck";
import { fixture, publish, type Fixture } from "./website.helpers";

vi.setConfig({ testTimeout: 30_000 });
afterEach(() => vi.unstubAllGlobals());

const IMAGES = ".context/assets/images/";
const HOME = "paste-be3b688afc175efb.png";
const OWN = "paste-0123456789abcdef.jpg";

function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}
/** An APP0 segment, then the frame header: height before width. */
const JPG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc0, 0, 11, 8, 0x01, 0x90, 0x03, 0x20, 1, 1, 0x11, 0,
]);

const front = (lines: string) => `---\n${lines}\n---\n\nWords.\n`;

describe("the line", () => {
  test("a favicon cannot point outside published pictures", () => {
    for (const value of ["../secret.png", "https://example.com/pixel.png", "x.svg", "a/b.png"]) {
      expect(previewImageField(front(`favicon: ${value}`))).toEqual({});
    }
  });

  test.each([
    [`image: ${HOME}`, HOME],
    [`image: "${HOME}"`, HOME],
    [`image: ![[${HOME}|400]]`, HOME],
    [`image: "[[${HOME}]]"`, HOME],
    [`image: ![card](${HOME})`, HOME],
    ["image: https://attacker.example/pixel.png", null],
    ["image: ../secret.png", null],
    ["image: folder/card.png", null],
    ["image: card.svg", null],
  ])("%s", (line, leaf) => {
    expect(websitePreviewImage(front(line))?.leaf).toBe(leaf);
  });

  test("is read from the frontmatter alone, and an empty one is none", () => {
    expect(websitePreviewImage(`image: ${HOME}\n`)).toBeNull();
    expect(websitePreviewImage(`---\ntitle: A\n---\nimage: ${HOME}\n`)).toBeNull();
    expect(websitePreviewImage(front("image:"))).toBeNull();
  });
});

describe("a picture's size", () => {
  const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));
  const webp = (chunk: string, rest: number[]) =>
    new Uint8Array([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBP"), ...ascii(chunk), 0, 0, 0, 0, ...rest]);
  test.each([
    ["png", png(1200, 630), { width: 1200, height: 630 }],
    ["jpeg", JPG, { width: 800, height: 400 }],
    ["gif", new Uint8Array([...ascii("GIF89a"), 0x20, 0x03, 0x90, 0x01]), { width: 800, height: 400 }],
    ["lossy webp", webp("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, 0x20, 0x03, 0x90, 0x01]), { width: 800, height: 400 }],
    ["lossless webp", webp("VP8L", [0x2f, 0x1f, 0xc3, 0x63, 0x00]), { width: 800, height: 400 }],
    ["extended webp", webp("VP8X", [0, 0, 0, 0, 0x1f, 0x03, 0, 0x8f, 0x01, 0]), { width: 800, height: 400 }],
    ["a cut-off file", png(1200, 630).subarray(0, 18), null],
    ["no size", png(0, 630), null],
    ["not a picture", new Uint8Array(40), null],
  ])("%s", (_name, bytes, expected) => {
    expect(imageDimensions(bytes)).toEqual(expected);
  });
});

async function post(f: Fixture, path: string, body: unknown): Promise<Response> {
  return await f.t.fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
const preview = async (f: Fixture, routePath: string) =>
  (await (await post(f, "/site/preview", { handle: "atlas", routePath })).json()) as {
    title: string | null;
    cardVersion: string | null;
    cardType: string | null;
  };

async function site(home: string): Promise<Fixture> {
  const f = await fixture();
  f.backend.seed(IMAGES + HOME, png(1200, 630));
  f.backend.seed(IMAGES + OWN, JPG);
  f.backend.seed(`${IMAGES}paste-4444444444444444.png`, new Uint8Array(MAX_PUBLISHED_IMAGE_BYTES + 1));
  f.backend.seed(`${IMAGES}paste-5555555555555555.png`, new TextEncoder().encode("<html>not a picture</html>"));
  f.backend.seed("website/index.md", front(home));
  f.backend.seed("website/writing.md", front("title: Writing"));
  f.backend.seed("website/own.md", front(`title: Own\nimage: ${OWN}`));
  f.backend.seed("website/team.md", front(`title: Team\naudience: members\nimage: ${OWN}`));
  f.backend.seed("website/linked.md", "---\ntitle: Linked\n---\n\nSee [the plan](../projects/secret-merger.md).\n");
  await publish(f);
  return f;
}

describe("the routes", () => {
  test("a favicon travels with its page and leaves the preview and other pages alone", async () => {
    const f = await site(`title: Home\nimage: ${OWN}\nfavicon: ![[${HOME}]]`);
    const page = await post(f, "/site/page", { handle: "atlas", routePath: "/" });
    expect(await page.json()).toMatchObject({ address: {
      favicon: HOME, previewImage: OWN, images: { [HOME]: expect.stringMatching(/^data:image\/png;base64,/) },
    } });
    expect((await preview(f, "/")).cardType).toBe("image/jpeg");
    const other = await post(f, "/site/page", { handle: "atlas", routePath: "/writing" });
    expect(await other.json()).not.toHaveProperty("address.favicon");
  });

  test("the home page's picture covers the site, and a page's own wins", async () => {
    const f = await site(`title: Home\nimage: ${HOME}`);
    const home = await preview(f, "/");
    expect(home).toMatchObject({ cardType: "image/png", cardWidth: 1200, cardHeight: 630 });
    expect(home.cardVersion).toMatch(/^[0-9a-f]{8}$/);
    expect((await preview(f, "/writing")).cardVersion).toBe(home.cardVersion);

    const own = await preview(f, "/own");
    expect(own).toMatchObject({ cardType: "image/jpeg", cardWidth: 800, cardHeight: 400 });
    expect(own.cardVersion).not.toBe(home.cardVersion);

    const card = await post(f, "/site/card", { handle: "atlas", routePath: "/own", version: own.cardVersion });
    expect(card.status).toBe(200);
    expect(card.headers.get("Content-Type")).toBe("image/jpeg");
    expect(new Uint8Array(await card.arrayBuffer())).toEqual(JPG);
    // Another page's version, or a made-up one, is no picture of this page.
    for (const version of [home.cardVersion, "00000000"]) {
      expect((await post(f, "/site/card", { handle: "atlas", routePath: "/own", version })).status).toBe(404);
    }
  });

  test("a page with no description still gets its first words, links reduced to their labels", async () => {
    const f = await site("title: Home");
    const shown = (await preview(f, "/linked")) as { description?: string | null };
    expect(shown.description).toBe("See the plan.");
  });

  test("a members-only page's picture never leaves", async () => {
    const f = await site("title: Home");
    expect(new Set(Object.values(await preview(f, "/team")))).toEqual(new Set([null]));
  });

  test("a members-only home page lends its picture to nobody", async () => {
    const f = await site(`title: Home\naudience: members\nimage: ${HOME}`);
    const page = await preview(f, "/writing");
    expect(page.title).toBe("Writing");
    expect(page).toMatchObject({ cardType: null });
  });

  test.each([
    ["nothing stored", "paste-9999999999999999.png"],
    ["one over the cap", "paste-4444444444444444.png"],
    ["bytes that are no picture", "paste-5555555555555555.png"],
    ["another site's address", "https://attacker.example/pixel.png"],
  ])("a line naming %s keeps the page and its drawn card", async (_name, value) => {
    const f = await site(`title: Home\nimage: ${value}`);
    const page = await preview(f, "/");
    expect(page.title).toBe("Atlas Studio");
    expect(page.cardVersion).toMatch(/^[0-9a-f]{8}$/);
    expect(page).toMatchObject({ cardType: null });
  });

  test("a saved line waits for Publish", async () => {
    const f = await site("title: Home");
    f.backend.seed("website/index.md", front(`title: Home\nimage: ${HOME}`));
    expect(await preview(f, "/")).toMatchObject({ cardType: null });
  });
});

test("the site check lists the picture, and says when the line names none", () => {
  const status = (objectKey: string, routePath: string) => ({
    objectKey, routePath, status: "live" as const, audience: "public" as const,
    title: "A", description: null, nav: null, problems: [],
  });
  const found = analyzeSite({
    handle: "atlas",
    ownedHosts: [],
    shares: [],
    statuses: [status("website/index.md", "/"), status("website/bad.md", "/bad")],
    pages: [
      { objectKey: "website/index.md", markdown: front(`image: ${HOME}`) },
      { objectKey: "website/bad.md", markdown: front("image: https://x.invalid/a.png") },
    ],
  });
  expect(found.pictures).toMatchObject([{ name: HOME, usedBy: ["website/index.md"] }]);
  expect(found.warnings).toEqual([
    { path: "website/bad.md", why: expect.stringContaining("names no picture stored here") },
  ]);
});
