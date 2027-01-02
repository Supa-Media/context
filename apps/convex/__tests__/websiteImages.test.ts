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
import { asUser } from "./fixtures.helpers";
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

  const ask = (f: Fixture, body: object, secret?: string) =>
    f.t.fetch("/site/page", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(secret === undefined ? {} : { Authorization: `Bearer ${secret}` }) },
      body: JSON.stringify({ handle: "atlas", ...body }),
    });
  const MEMBERS = `---\ntitle: Team\naudience: members\n---\n\n![[paste-5ec2e75ec2e75ec2.png]]\n`;
  const DRAFT = `---\ntitle: Hidden\ndraft: true\n---\n\n![[paste-5ec2e75ec2e75ec2.png]]\n`;
  const GATEWAY = "a-gateway-secret-for-this-test-only";

  test("asked for linked, a page names every picture it shows and reads none, however many and however large", async () => {
    const many = Array.from({ length: 60 }, (_, at) => `paste-${String(at).padStart(16, "a")}.png`);
    const f = await site({ "website/photos.md": `---\ntitle: Photos\nfavicon: paste-be3b688afc175efb.png\n---\n\n${many.map((leaf) => `![[${leaf}]]`).join("\n")}\n` });
    const read = vi.spyOn(operations, "executeOperation");
    const { address } = (await (await ask(f, { routePath: "/photos", pictures: "linked" })).json()) as { address: { images: Record<string, string> } };
    expect(Object.keys(address.images).sort()).toEqual([...many, "paste-be3b688afc175efb.png"].sort());
    for (const url of Object.values(address.images)) expect(url).toMatch(/^\/_site\/picture\/atlas\/[0-9a-f]{64}\.png\?path=%2Fphotos$/);
    expect(new Set(Object.values(address.images)).size).toBe(61);
    expect(read.mock.calls.length).toBeGreaterThan(0);
    for (const [, , operation] of read.mock.calls) {
      if (operation.kind === "readPublishedImages") expect(operation.leaves).toEqual([]);
      expect(operation.kind).not.toBe("readImage");
    }
    read.mockRestore();
    // Signed in or not, the app's own question is answered the same.
    const seen = await f.t.action(api.functions.websites.resolveAddress, { handle: "atlas", routePath: "/photos", pictures: "linked" });
    expect(seen).toMatchObject({ kind: "page", images: address.images });
  });

  test("one picture's bytes come only for a page that shows it to anyone", async () => {
    const f = await site({ "website/team.md": MEMBERS, "website/hidden.md": DRAFT });
    const shown = await ask(f, { routePath: "/", picture: "paste-be3b688afc175efb.png" });
    expect([shown.status, new Uint8Array(await shown.arrayBuffer())]).toEqual([200, PNG]);
    // Over what an inline picture may be, under what can be stored.
    expect((await ask(f, { routePath: "/", picture: "paste-4444444444444444.png" })).status).toBe(200);
    for (const [routePath, picture] of [
      ["/", "paste-5ec2e75ec2e75ec2.png"], // stored, not on this page
      ["/", "paste-c0dec0dec0dec0de.png"], // only in code
      ["/", "paste-9999999999999999.png"], // not stored
      ["/", "../secret.md"],
      ["/team", "paste-5ec2e75ec2e75ec2.png"],
      ["/hidden", "paste-5ec2e75ec2e75ec2.png"],
      ["/absent", "paste-be3b688afc175efb.png"],
    ]) {
      expect([routePath, picture, (await ask(f, { routePath, picture })).status]).toEqual([routePath, picture, 404]);
    }
  });

  test("storage that does not answer is never told as a picture that is not there", async () => {
    vi.stubEnv("GATEWAY_SECRET", GATEWAY);
    const f = await site();
    const whole = operations.executeOperation;
    const down = (kind: string) => vi.spyOn(operations, "executeOperation").mockImplementation(async (...args) => {
      if (args[2].kind === kind) throw new Error("storage down");
      return await whole(...args);
    });
    const reads = down("readImage");
    expect((await ask(f, { routePath: "/", picture: "paste-be3b688afc175efb.png" })).status).toBe(503);
    reads.mockRestore();
    expect((await ask(f, { routePath: "/", picture: "paste-be3b688afc175efb.png" })).status).toBe(200);
  });

  test("which workspace a page is in is said to the gateway alone, with the page's pictures and no credential", async () => {
    vi.stubEnv("GATEWAY_SECRET", GATEWAY);
    const f = await site({ "website/team.md": MEMBERS, "website/hidden.md": DRAFT });
    for (const secret of [undefined, "another"]) {
      const refused = await ask(f, { routePath: "/", pictures: "held" }, secret);
      expect([refused.status, (await refused.text()).includes(f.workspaceId)]).toEqual([401, false]);
    }
    const held = await (await ask(f, { routePath: "/", pictures: "held" }, GATEWAY)).json();
    expect(held).toEqual({ pictures: { workspaceId: f.workspaceId, leaves: ["paste-be3b688afc175efb.png", "paste-4444444444444444.png", "paste-9999999999999999.png", "paste-0123456789abcdef.jpg"] } });
    for (const routePath of ["/team", "/hidden", "/absent"]) {
      expect(await (await ask(f, { routePath, pictures: "held" }, GATEWAY)).json()).toEqual({ pictures: null });
    }
  });

  test("a members-only page names no address, and still carries its pictures to a member's app", async () => {
    const f = await site({ "website/team.md": MEMBERS });
    const { address } = (await (await ask(f, { routePath: "/team", pictures: "linked" })).json()) as { address: { kind: string } };
    expect(address.kind).toBe("authentication_required");
    expect(JSON.stringify(address)).not.toContain("_site/picture");
    const seen = await asUser(f.t, f.owner).action(api.functions.websites.resolveAddress, { handle: "atlas", routePath: "/team", pictures: "linked" });
    expect(seen).toMatchObject({ images: { "paste-5ec2e75ec2e75ec2.png": EXPECTED["paste-be3b688afc175efb.png"] } });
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
