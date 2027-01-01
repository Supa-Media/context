/**
 * The picture on an alert, fetched by a phone with no sign-in (`src/live/alertPicture.js`): through the gateway's own
 * front door, over real workspace objects (`mailActWorld.mjs`). Invented people, bots and pictures only.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import worker from "../src/index.js";
import { ALERT_PICTURE_PATH, KEY_MS, alertPicture } from "../src/live/alertPicture.js";
import { actWorld } from "./mailActWorld.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";

const LEAF = "upload-0123456789abcdef.png";
const OTHER = "upload-fedcba9876543210.png";
const CARD = "bots/nora/cedar/about.md";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const cardOf = (avatar) => `---\nholder: Cedar\nkind: agent\nbot: cedar\nbelongs_to: "@nora"\navatar: ${avatar}\n---\n\n# Cedar\n`;

async function world() {
  const w = await actWorld({ settings: { PUBLIC_ORIGIN: "https://gateway.test" } });
  const files = new Map([[LEAF, PNG], [OTHER, PNG]]);
  const asked = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input?.url ?? input));
    const leaf = decodeURIComponent(url.pathname).split("/").at(-1);
    asked.push(leaf);
    const held = url.hostname.endsWith("example-mail-act.test") ? files.get(leaf) : undefined;
    if (!held) return new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
    const method = (init?.method ?? input?.method ?? "GET").toUpperCase();
    return new Response(method === "HEAD" ? null : held, { status: 200, headers: { etag: '"1"', "content-type": "image/png", "content-length": String(held.byteLength) } });
  };
  const team = w.team;
  // The object decides who may open what, as a workspace's does in production, and it has an Areas folder.
  team.access.put({ version: 1, rows: [], pending: [], accounts: true, sealsChats: false, moving: 0 });
  await w.put("areas/product/about.md", "---\njob: area\n---\n\n# Product\n");
  const noteId = await w.put(CARD, cardOf(LEAF));
  const get = async (key, { method = "GET", path = ALERT_PICTURE_PATH, headers = key === null ? {} : { authorization: `Bearer ${key}` } } = {}) => {
    const { ctx, settle } = createWorkerCtx();
    const response = await worker.fetch(new Request(`https://gateway.test${path}`, { method, headers }), w.env, ctx);
    const bytes = new Uint8Array(await response.arrayBuffer());
    await settle();
    return { status: response.status, headers: response.headers, bytes };
  };
  const made = async (more = {}, now = Date.now()) => await alertPicture(w.env, { workspaceId: "wTeam", userId: "ulee", card: CARD, image: LEAF, ...more }, now);
  return { ...w, files, asked, noteId, get, made };
}

/** Every refusal is this one, so nothing can be learned from which. */
const isNothing = (answer, what) => {
  assert.equal(answer.status, 404, what);
  assert.equal(answer.bytes.byteLength, 0, what);
  assert.equal(answer.headers.get("cache-control"), "no-store", what);
};

test("a key opens the one picture on the card, and nothing keeps it", async () => {
  const w = await world();
  const { picture, key } = await w.made();
  assert.equal(picture, "https://gateway.test/api/alert-picture");
  assert.match(key, /^[A-Za-z0-9_-]{40,1200}$/);
  const got = await w.get(key);
  assert.equal(got.status, 200);
  assert.deepEqual(got.bytes, PNG);
  assert.equal(got.headers.get("content-type"), "image/png");
  assert.equal(got.headers.get("cache-control"), "no-store");
  assert.equal(got.headers.get("x-content-type-options"), "nosniff");
});

test("a key says nothing to whoever carries it, and no two are alike", async () => {
  const w = await world();
  const one = await w.made();
  const two = await w.made();
  assert.notEqual(one.key, two.key);
  const plain = Buffer.from(one.key, "base64url").toString("latin1");
  for (const word of ["wTeam", "ulee", "cedar", "nora", LEAF, "upload"]) assert.equal(`${one.picture}${one.key}${plain}`.includes(word), false, word);
});

test("no key, a key in the address, an altered, old or foreign one: the same empty answer, and no file is asked for", async () => {
  const w = await world();
  const { key } = await w.made();
  w.asked.length = 0;
  isNothing(await w.get(null), "none");
  isNothing(await w.get(null, { path: `${ALERT_PICTURE_PATH}?key=${key}` }), "in the address");
  isNothing(await w.get(`${key.slice(0, -2)}${key.endsWith("AA") ? "BB" : "AA"}`), "altered");
  isNothing(await w.get("x".repeat(5_000)), "huge");
  isNothing(await w.get((await w.made({}, Date.now() - KEY_MS - 1)).key), "old");
  isNothing(await w.get((await alertPicture({ ...w.env, GATEWAY_SECRET: "another-secret-entirely-0123456789" }, { workspaceId: "wTeam", userId: "ulee", card: CARD, image: LEAF })).key), "sealed elsewhere");
  assert.deepEqual(w.asked, []);
  assert.equal(KEY_MS, 15 * 60 * 1000);
});

test("a person who can no longer open the card, or has left, gets nothing, whatever the key says", async () => {
  const w = await world();
  const { key } = await w.made();
  const rules = w.team.rows.rules("member");
  w.team.rows.putRules({ ...rules, etag: "m.9", accessVersion: 9, notes: [{ path: CARD, visibility: "private" }] });
  w.asked.length = 0;
  isNothing(await w.get(key), "closed");
  assert.deepEqual(w.asked, []);
  w.team.rows.putRules({ ...rules, etag: "m.10", accessVersion: 10, notes: [] });
  assert.equal((await w.get(key)).status, 200);
  w.team.members.remove("members", ["ulee"], 99);
  isNothing(await w.get(key), "left");
});

test("only the picture the card names now: not one it used to name, nor another file of the workspace's", async () => {
  const w = await world();
  const { key } = await w.made();
  assert.equal((await w.get(key)).status, 200);
  isNothing(await w.get((await w.made({ image: OTHER })).key), "never named");
  isNothing(await w.get((await w.made({ card: "bots/nora/atlas/about.md" })).key), "another bot's card");
  isNothing(await w.get((await w.made({ card: "organization/positions/founder/about.md" })).key), "no bot's card");
  isNothing(await w.get((await w.made({ workspaceId: "pnora" })).key), "another workspace");
  await w.team.objects.put(`notes/${w.noteId}.md`, cardOf(OTHER));
  w.team.onTreeChange?.({ paths: [CARD] });
  w.team.areaRoutines.bots.forget();
  isNothing(await w.get(key), "used to name");
});

test("a picture that is gone or too big for an alert is nothing", async () => {
  const w = await world();
  const { key } = await w.made();
  assert.equal((await w.get(key)).status, 200);
  w.files.set(LEAF, new Uint8Array(2_000_001));
  isNothing(await w.get(key), "too big");
  w.files.delete(LEAF);
  isNothing(await w.get(key), "gone");
});

test("it only reads, and no key is made where one could not be opened", async () => {
  const w = await world();
  const { key } = await w.made();
  assert.equal((await w.get(key, { method: "POST" })).status, 405);
  for (const env of [{ ...w.env, GATEWAY_SECRET: undefined }, { ...w.env, PUBLIC_ORIGIN: undefined }, { ...w.env, PUBLIC_ORIGIN: "http://gateway.test" }]) {
    assert.equal(await alertPicture(env, { workspaceId: "wTeam", userId: "ulee", card: CARD, image: LEAF }), null);
  }
  for (const image of ["../secret.png", "logo.svg", "notes/a.md", ""]) assert.equal(await w.made({ image }), null, image);
});

test("no line that is logged holds the key", async () => {
  const w = await world();
  const { key } = await w.made();
  const was = { log: console.log, warn: console.warn, error: console.error };
  const said = [];
  for (const each of Object.keys(was)) console[each] = (...args) => said.push(args.map(String).join(" "));
  try {
    await w.get(key);
    w.files.delete(LEAF);
    await w.get(key);
  } finally {
    Object.assign(console, was);
  }
  assert.equal(said.join("\n").includes(key.slice(0, 24)), false);
});
