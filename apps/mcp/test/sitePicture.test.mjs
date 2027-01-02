/**
 * A published page's picture, asked for by nobody in particular (`src/http/sitePicture.js`): through the gateway's own
 * front door, over real workspace objects (`mailActWorld.mjs`). Invented pages and pictures only.
 */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { PUBLISHED_KEPT_MS, SITE_PICTURE_PATH, forgetPublishedPictures, handleSitePicture } from "../src/http/sitePicture.js";
import worker from "../src/index.js";
import { openedForPublishedPicture, openedFromObject } from "../src/store/objectBinding.js";
import { sealBinding } from "../src/workspaceStore/bindingSeal.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { actWorld } from "./mailActWorld.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";

const SHOWN = "paste-0123456789abcdef.png";
const HIDDEN = "paste-fedcba9876543210.png";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const PAGE = { handle: "atlas", routePath: "/brief" };

beforeEach(() => forgetPublishedPictures());

async function world() {
  const w = await actWorld({ settings: { PUBLIC_ORIGIN: "https://gateway.test", CONTROL_PLANE_URL: "https://control-plane.test" } });
  const files = new Map([[SHOWN, PNG], [HIDDEN, PNG]]);
  const state = { pages: new Map([["atlas/brief", { workspaceId: "wTeam", leaves: [SHOWN] }]]), down: false, asked: [], read: [] };
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input?.url ?? input));
    if (url.hostname === "control-plane.test") {
      state.asked.push({ path: url.pathname, body: JSON.parse(init.body), authorization: new Headers(init.headers).get("authorization") });
      if (state.down) return new Response(null, { status: 500 });
      const { handle, routePath } = JSON.parse(init.body);
      return Response.json({ pictures: state.pages.get(handle + routePath) ?? null });
    }
    const leaf = decodeURIComponent(url.pathname).split("/").at(-1);
    state.read.push(leaf);
    const held = url.hostname.endsWith("example-mail-act.test") ? files.get(leaf) : undefined;
    if (!held) return new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
    const method = (init?.method ?? input?.method ?? "GET").toUpperCase();
    return new Response(method === "HEAD" ? null : held, { status: 200, headers: { etag: '"1"', "content-type": "image/png", "content-length": String(held.byteLength) } });
  };
  const ask = async (body, { method = "POST" } = {}) => {
    const { ctx, settle } = createWorkerCtx();
    const response = await worker.fetch(new Request(`https://gateway.test${SITE_PICTURE_PATH}`, { method, ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}) }), w.env, ctx);
    const bytes = new Uint8Array(await response.arrayBuffer());
    await settle();
    return { status: response.status, headers: response.headers, bytes };
  };
  return { ...w, files, state, ask };
}

const isNone = (answer, what) => {
  assert.equal(answer.status, 404, what);
  assert.equal(answer.headers.get("site-picture"), "none", what);
  assert.equal(answer.bytes.byteLength, 0, what);
};

test("a picture its page shows is read from the workspace's storage, and no credential is asked of the control plane", async () => {
  const w = await world();
  const got = await w.ask({ ...PAGE, leaf: SHOWN });
  assert.equal(got.status, 200);
  assert.deepEqual(got.bytes, PNG);
  assert.equal(got.headers.get("content-type"), "image/png");
  assert.equal(got.headers.get("cache-control"), "no-store");
  assert.equal(got.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(w.state.asked.map(({ path, body }) => [path, body]), [["/site/page", { ...PAGE, pictures: "held" }]]);
  assert.equal(w.state.asked[0].authorization, `Bearer ${w.env.GATEWAY_SECRET}`);
});

test("a picture the page does not show is never read, though it is stored beside one that is", async () => {
  const w = await world();
  isNone(await w.ask({ ...PAGE, leaf: HIDDEN }), "not shown");
  isNone(await w.ask({ handle: "atlas", routePath: "/draft", leaf: SHOWN }), "no such page for a stranger");
  isNone(await w.ask({ handle: "nobody", routePath: "/brief", leaf: SHOWN }), "another site");
  assert.deepEqual(w.state.read, []);
});

test("a caller cannot name a workspace, a key or anything but a picture, and nothing is asked for those", async () => {
  const w = await world();
  w.state.pages.set("atlas/brief", { workspaceId: "wTeam", leaves: [SHOWN, "file-0123.pdf", "../notes/x.png", "notes.md"] });
  for (const leaf of ["file-0123.pdf", "../notes/x.png", "notes.md", `.context/assets/images/${SHOWN}`, "", null, 7]) isNone(await w.ask({ ...PAGE, leaf }), String(leaf));
  isNone(await w.ask("{"), "not JSON");
  isNone(await w.ask("null"), "null");
  isNone(await w.ask({ ...PAGE, leaf: SHOWN, more: "x".repeat(5_000) }), "huge");
  isNone(await w.ask({ handle: "Atlas/..", routePath: "/brief", leaf: SHOWN }), "no handle");
  assert.deepEqual([w.state.asked, w.state.read], [[], []]);
  await w.ask({ ...PAGE, leaf: SHOWN, workspaceId: "pnora" });
  assert.deepEqual(w.state.asked[0].body, { ...PAGE, pictures: "held" });
  assert.equal((await w.ask(null, { method: "GET" })).status, 405);
});

test("one that is gone or over what can be stored is none; storage nobody can open is not an answer", async () => {
  const w = await world();
  w.files.delete(SHOWN);
  isNone(await w.ask({ ...PAGE, leaf: SHOWN }), "gone");
  w.files.set(SHOWN, new Uint8Array(5_000_001));
  isNone(await w.ask({ ...PAGE, leaf: SHOWN }), "too big");
  w.files.set(SHOWN, PNG);
  w.team.binding.clear();
  const closed = await w.ask({ ...PAGE, leaf: SHOWN });
  assert.deepEqual([closed.status, closed.headers.get("site-picture")], [503, null]);
});

test("a control plane that does not answer is not an answer, and the next picture asks again", async () => {
  const w = await world();
  w.state.down = true;
  assert.equal((await w.ask({ ...PAGE, leaf: SHOWN })).status, 503);
  w.state.down = false;
  assert.equal((await w.ask({ ...PAGE, leaf: SHOWN })).status, 200);
});

test("a page's pictures are a question or two, and a page taken back is judged again within half a minute", async () => {
  const w = await world();
  const at = Date.now();
  const ask = (now, leaf = SHOWN) => handleSitePicture(new Request(`https://gateway.test${SITE_PICTURE_PATH}`, { method: "POST", body: JSON.stringify({ ...PAGE, leaf }) }), w.env, now);
  assert.equal((await ask(at)).status, 200);
  const many = await Promise.all(Array.from({ length: 20 }, () => ask(at)));
  assert.deepEqual(new Set(many.map(({ status }) => status)), new Set([200]));
  assert.equal(w.state.asked.length, 1);
  // Published a moment later: a list from before never says a picture is not there.
  w.state.pages.set("atlas/brief", { workspaceId: "wTeam", leaves: [SHOWN, HIDDEN] });
  assert.equal((await ask(at + 1_000, HIDDEN)).status, 200);
  assert.equal(w.state.asked.length, 2);
  w.state.pages.clear();
  assert.equal((await ask(at + 1_000 + PUBLISHED_KEPT_MS)).status, 404);
  assert.equal(w.state.asked.length, 3);
});

test("the object gives a picture's reader no rules, and its binding opens for its own workspace alone", async () => {
  const w = await world();
  const held = await workspaceClient(w.env, "wTeam").openForPicture();
  assert.equal(held.rules, null);
  assert.equal(held.member, false);
  // The answer is refused to anybody's session: it is not a member's, a guest's or a chat's.
  const session = { workspaceId: "wTeam", actorUserId: "ustranger", scope: "team", grantedGroups: [] };
  assert.equal((await openedFromObject(session, w.env, { client: { open: async () => held } })).opened, null);

  const { opened } = await openedForPublishedPicture("wTeam", w.env);
  assert.equal(opened.binding.workspaceId, "wTeam");
  assert.equal(opened.privacy, null);
  const other = { openForPicture: async () => held };
  assert.equal((await openedForPublishedPicture("pnora", w.env, { client: other })).opened, null, "sealed for another workspace");
  assert.equal((await openedForPublishedPicture("wTeam", { ...w.env, GATEWAY_SECRET: "another-secret-entirely-0123456789" }, { client: other })).opened, null);
  assert.equal((await openedForPublishedPicture("wTeam", w.env, { client: { openForPicture: async () => ({ ...held, reader: undefined }) } })).reason, "reader_refused");
  const temporary = await sealBinding({ ...opened, binding: { ...opened.binding, sessionToken: "t" } }, { secret: w.env.GATEWAY_SECRET, workspaceId: "wTeam" });
  const old = { openForPicture: async () => ({ ...held, binding: { sealed: temporary, at: Date.now() - 5 * 60_000 } }) };
  assert.equal((await openedForPublishedPicture("wTeam", w.env, { client: old })).reason, "stale");
});
