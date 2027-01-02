/**
 * A published page carries the pasted pictures it embeds.
 *
 * A site loads no images, so `![[paste-….png]]` on a page arrives with the page
 * as an inline picture, the way its emoji do. Publishing a page publishes the
 * pictures in it and nothing else: an object the page does not embed, one named
 * only inside code, a path out of the store and a picture over the cap never
 * leave.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as operations from "../functions/lib/filesFns/executeOperation";
import { api } from "../_generated/api";
import { memoryStore } from "./storeStub.helpers";
import { publishedImageBatch } from "../functions/lib/fileOps/publishedImages";
import { MAX_PUBLISHED_IMAGE_BYTES, picturesThatFit } from "../functions/lib/websites/images";
import { heavyPages } from "../functions/lib/websites/siteCheck";
import { fixture, publish, type Fixture } from "./website.helpers";

// Each test keys a workspace and runs its tree to the end, which takes longer than the default five seconds.
vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => vi.stubEnv("HOME_SITE_HANDLE", "atlas"));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const IMAGES = ".context/assets/images/";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 3, 4]);
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

async function site(more: Record<string, Uint8Array | string> = {}): Promise<Fixture> {
  const f = await fixture();
  for (const [key, value] of Object.entries(more)) f.backend.seed(key, value);
  f.backend.seed(`${IMAGES}paste-be3b688afc175efb.png`, PNG);
  f.backend.seed(`${IMAGES}paste-0123456789abcdef.jpg`, JPG);
  f.backend.seed(`${IMAGES}paste-5ec2e75ec2e75ec2.png`, PNG);
  f.backend.seed(`${IMAGES}paste-c0dec0dec0dec0de.png`, PNG);
  f.backend.seed(`${IMAGES}paste-4444444444444444.png`, new Uint8Array(MAX_PUBLISHED_IMAGE_BYTES + 1));
  f.backend.seed("website/secret.md", "---\nvisibility: private\n---\n\nnot a picture");
  f.backend.seed(
    "website/index.md",
    [
      "---\ntitle: Welcome\nnav: 0\n---\n",
      "Onboarding",
      "![[paste-be3b688afc175efb.png|356]] <!-- context: align=center -->",
      "![a photo](paste-0123456789abcdef.jpg)",
      "![[paste-4444444444444444.png]] ![[paste-9999999999999999.png]]",
      "![[../secret.md]] ![[https://attacker.example/pixel.png]]",
      "`![[paste-c0dec0dec0dec0de.png]]`",
      "",
    ].join("\n"),
  );
  await publish(f);
  return f;
}

const EXPECTED = {
  "paste-be3b688afc175efb.png": `data:image/png;base64,${base64(PNG)}`,
  "paste-0123456789abcdef.jpg": `data:image/jpeg;base64,${base64(JPG)}`,
};

describe("a published page's pasted pictures", () => {
  test("the batch checks each leaf and fills the budget in order within its workspace", async () => {
    const store = memoryStore();
    const other = memoryStore();
    other.seed(IMAGES + "elsewhere.png", PNG);
    store.seed(IMAGES + "first.png", new Uint8Array(MAX_PUBLISHED_IMAGE_BYTES));
    store.seed(IMAGES + "second.png", new Uint8Array(MAX_PUBLISHED_IMAGE_BYTES - 1));
    store.seed(IMAGES + "too-much.jpg", JPG);
    store.seed(IMAGES + "last.png", new Uint8Array(1));
    store.seed(IMAGES + "markup.svg", PNG);
    store.seed(IMAGES + "after.png", PNG);
    const result = await publishedImageBatch(store, [
      "elsewhere.png", "../private.png", "markup.svg", "first.png", "first.png",
      "second.png", "too-much.jpg", "last.png", "after.png",
    ]);
    expect(result.map(p => p.leaf)).toEqual(["first.png", "second.png", "last.png"]);
    expect(result.reduce((total, p) => total + p.bytes.byteLength, 0)).toBe(4 * 1024 * 1024);
  });

  test("a batch reads at most 24 distinct permitted leaves", async () => {
    const store = memoryStore();
    const leaves = Array.from({ length: 25 }, (_, i) => `leaf-${i}.png`);
    for (const leaf of leaves) store.seed(IMAGES + leaf, PNG);
    const get = vi.spyOn(store, "get");
    const result = await publishedImageBatch(store, leaves);
    expect(result.map(p => p.leaf)).toEqual(leaves.slice(0, 24));
    expect(get).toHaveBeenCalledTimes(24);
  });

  // 2027-01-01: one more photo took a page of 25 past 4 MB, and ten of the others turned into words.
  test("a page shows 40 pictures and 7 MB of them, more than other answers", async () => {
    const photos = Array.from({ length: 25 }, (_, i) => `paste-${String(i).padStart(16, "0")}.jpg`);
    const f = await site({
      ...Object.fromEntries(photos.map((photo) => [IMAGES + photo, new Uint8Array(240_000)])),
      "website/photos.md": ["---\ntitle: Photos\nfavicon: paste-be3b688afc175efb.png\n---\n", ...photos.map((photo) => `![a photo](${photo})`), ""].join("\n"),
    });
    const answer = await f.t.action(api.functions.websites.resolvePage, { handle: "atlas", routePath: "/photos" });
    expect(Object.keys((answer.kind === "page" && answer.images) || {})).toHaveLength(26);

    const store = memoryStore();
    const many = Array.from({ length: 41 }, (_, i) => `leaf-${i}.png`);
    for (const leaf of many) store.seed(IMAGES + leaf, PNG);
    expect(await publishedImageBatch(store, many, true)).toHaveLength(40);
    for (const leaf of many.slice(0, 4)) store.seed(IMAGES + leaf, new Uint8Array(MAX_PUBLISHED_IMAGE_BYTES));
    const heavy = await publishedImageBatch(store, many.slice(0, 4), true);
    expect(heavy).toHaveLength(3);
  });

  test("a heavy design leaves out the page's last pictures instead of taking the answer over", () => {
    const images = { "icon.png": "x".repeat(50), "a.png": "x".repeat(400), "b.png": "x".repeat(400) };
    expect(Object.keys(picturesThatFit({ images }, "", 1_000).images!)).toEqual(["icon.png", "a.png", "b.png"]);
    expect(Object.keys(picturesThatFit({ images }, "y".repeat(300), 1_000).images!)).toEqual(["icon.png", "a.png"]);
    expect(picturesThatFit({ images }, "y".repeat(1_000), 1_000)).toEqual({});
  });

  test("the site check names a page whose pictures come to more than it draws", () => {
    const names = ["a.png", "b.png", "c.png", "d.png"];
    const pictures = names.map((name) => ({ name, bytes: MAX_PUBLISHED_IMAGE_BYTES, usedBy: [], labels: [], problem: null }));
    const page = (objectKey: string, leaves: string[]) => ({ objectKey, markdown: leaves.map((leaf) => `![[${leaf}]]`).join("\n") });
    const warnings = heavyPages([page("website/full.md", names), page("website/fits.md", names.slice(0, 3))], pictures);
    expect(warnings.map((warning) => warning.path)).toEqual(["website/full.md"]);
    expect(warnings[0]!.why).toContain("8.0 MB");
  });

  test("one scoped store open for the page, even with missing and oversized pictures", async () => {
    const f = await site();
    const spy = vi.spyOn(operations, "executeOperation");
    try {
      const answer = await f.t.action(api.functions.websites.resolvePage, { handle: "atlas", routePath: "/" });
      expect(answer.kind === "page" && answer.images).toEqual(EXPECTED);
      const reads = spy.mock.calls.filter(([, , op]) => ["readImage", "readPublishedImages"].includes(op.kind));
      expect(reads).toHaveLength(1);
      expect(reads[0]![2]).toEqual({
        kind: "readPublishedImages",
        leaves: ["paste-be3b688afc175efb.png", "paste-4444444444444444.png", "paste-9999999999999999.png", "paste-0123456789abcdef.jpg"],
        forPage: true,
      });
    } finally {
      spy.mockRestore();
    }
  });

  // 2027-01-01: a page of photos near the limit lost its tab icon, and nothing said so.
  test("the page's own icon is counted before its photos, so they never push it out", async () => {
    const photos = ["1", "2", "3", "4"].map((digit) => `paste-${digit.repeat(16)}.jpg`);
    const f = await site({
      ...Object.fromEntries(photos.map((photo) => [IMAGES + photo, new Uint8Array(MAX_PUBLISHED_IMAGE_BYTES)])),
      "website/photos.md": ["---\ntitle: Photos\nfavicon: paste-be3b688afc175efb.png\n---\n", ...photos.map((photo) => `![a photo](${photo})`), ""].join("\n"),
    });
    const answer = await f.t.action(api.functions.websites.resolvePage, { handle: "atlas", routePath: "/photos" });
    expect(Object.keys((answer.kind === "page" && answer.images) || {}).sort()).toEqual([...photos.slice(0, 3), "paste-be3b688afc175efb.png"]);
  });

  test("travel with the page, and only the ones it embeds outside code", async () => {
    const f = await site();
    const resolved = await f.t.action(api.functions.websites.resolvePage, { handle: "atlas", routePath: "/" });
    expect(resolved.kind).toBe("page");
    expect(resolved.kind === "page" ? resolved.images : undefined).toEqual(EXPECTED);
  });

  test("the homepage snapshot carries the same, and nothing it does not embed", async () => {
    const f = await site();
    const answer = await f.t.fetch("/site/home", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handle: "atlas" }),
    });
    const body = (await answer.json()) as { images: Record<string, string> };
    expect(body.images).toEqual(EXPECTED);
  });

  test("the edge copy keeps them, so a kept copy draws them too", async () => {
    const f = await site();
    const answer = await f.t.fetch("/site/page", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handle: "atlas", routePath: "/" }),
    });
    const body = (await answer.json()) as { address: { images?: Record<string, string> } };
    expect(body.address.images).toEqual(EXPECTED);
  });

  test("a page that embeds none carries none", async () => {
    const f = await fixture();
    f.backend.seed(`${IMAGES}paste-be3b688afc175efb.png`, PNG);
    f.backend.seed("website/index.md", "---\ntitle: Welcome\n---\n\nNo pictures here.\n");
    await publish(f);
    const resolved = await f.t.action(api.functions.websites.resolvePage, { handle: "atlas", routePath: "/" });
    expect(resolved).not.toHaveProperty("images");
  });
});
