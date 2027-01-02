/**
 * Share links answered over the gateway's own front door (`src/http/shareLinks.js`), on real workspace objects
 * (`mailActWorld.mjs`): what a link opens for a stranger and for the app's signed-in reader, the pictures it gives, and
 * what its card says. The links come from a control plane that hands them over once. Invented people and notes only.
 */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import worker from "../src/index.js";
import { ControlPlaneError } from "../src/controlPlane.js";
import { handleShareLinks, SHARE_PATHS } from "../src/http/shareLinks.js";
import { serveShareIndex, SHARE_INDEX_OPS, shareTokenHash } from "../src/workspaceStore/shareTokens.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { actWorld } from "./mailActWorld.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";

const SHOWN = "paste-0123456789abcdef.png";
const HIDDEN = "paste-fedcba9876543210.png";
const COVER = "card-0123456789abcdef-01234567.png";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const PLAN = "areas/plans/plan.md";
const PAGE = "areas/plans/launch.page.md";
const old = async (word) => await shareTokenHash(`old ${word}`);

let w;
beforeEach(async () => {
  w = await actWorld({ settings: { PUBLIC_ORIGIN: "https://gateway.test", CONTROL_PLANE_URL: "https://control-plane.test" } });
  await w.put(PLAN, `# Plan\n\n![[${SHOWN}]]\n`);
  await w.put("areas/plans/other.md", `# Other\n\n![[${HIDDEN}]]\n`);
  await w.put(PAGE, "# Launch\n");
  await w.put("areas/private/pay.md", "# Pay\n");
  w.links = [];
  w.asked = [];
  w.read = [];
  w.down = false;
  w.emails = [];
  const files = new Set([SHOWN, HIDDEN, COVER]);
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input?.url ?? input));
    if (url.hostname === "control-plane.test") {
      const body = JSON.parse(init.body);
      if (url.pathname !== "/gateway/links/list") return Response.json({ error: "not_found" }, { status: 404 });
      w.asked.push(body);
      if (w.down) return new Response(null, { status: 500 });
      if (body.workspaceId !== undefined) return Response.json({ links: body.workspaceId === "wTeam" ? w.links : [] });
      if (body.reader !== undefined) return Response.json({ emails: w.emails });
      const { token, handle, slug } = body.home;
      if (handle === "team" && slug === "about") return Response.json({ home: { workspaceId: "wTeam", slug: null, website: { title: "About us" } } });
      const known = token === undefined ? handle.replace(/^@/, "") === "team" : (await Promise.all(w.links.map(async ({ legacyHash }) => legacyHash === (await shareTokenHash(token))))).includes(true);
      return Response.json({ home: { workspaceId: known ? "wTeam" : null, slug: known ? (slug ?? null) : null, website: null } });
    }
    const leaf = decodeURIComponent(url.pathname).split("/").at(-1);
    w.read.push(leaf);
    if (!url.hostname.endsWith("example-mail-act.test") || !files.has(leaf)) return new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
    return new Response((init?.method ?? input?.method) === "HEAD" ? null : PNG, { status: 200, headers: { etag: '"1"', "content-type": "image/png", "content-length": String(PNG.byteLength) } });
  };
});

/** One link as the control plane hands it over. */
const held = async (word, fields = {}) => {
  w.links.push({ legacyHash: await shareTokenHash(await old(word)), entryId: w.idAt(fields.entryPath ?? PLAN), entryPath: PLAN, entryKind: "note", audience: "anyone", sharedBy: "unora", createdAt: 5, title: word, showTitle: true, ...fields });
  return { token: await old(word) };
};
const post = async (path, body, { as, method = "POST", token = as === undefined ? undefined : w.tokens[as] } = {}) => {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(new Request(`https://gateway.test${path}`, { method, headers: token === undefined ? {} : { authorization: `Bearer ${token}` }, ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}) }), w.env, ctx);
  const bytes = new Uint8Array(await response.arrayBuffer());
  await settle();
  const type = response.headers.get("content-type") ?? "";
  return { status: response.status, headers: response.headers, bytes, body: type.includes("json") ? JSON.parse(new TextDecoder().decode(bytes)) : null };
};
const open = async (body, as) => (await post("/share/open", body, { as })).body;

test("a link opens its note for anybody, by its token or its name, and nothing it does not name", async () => {
  const link = await held("Plan", { slug: "plan" });
  for (const by of [link, { handle: "team", slug: "plan" }, { handle: "@team", slug: "plan" }]) {
    const { view } = await open(by);
    assert.deepEqual([view.opens, view.kind, view.path, view.entryPath, view.mayEdit, view.workspace], ["content", "note", "plan.md", "plan.md", false, null], JSON.stringify(by));
    assert.match(view.text, /^# Plan/);
    assert.equal(view.openToAnyone, true);
  }
  const answer = await post("/share/open", link);
  assert.equal(answer.headers.get("cache-control"), "no-store");
  assert.equal(answer.headers.get("access-control-allow-origin"), "*");
  for (const by of [{ token: "f".repeat(64) }, { token: "no" }, { token: 7 }, {}, { handle: "team", slug: "none" }, { handle: "nobody", slug: "plan" }, { ...link, path: "areas/plans/other.md" }, { ...link, path: "" }, { handle: "team", slug: "about" }]) {
    const refused = await post("/share/open", by);
    assert.deepEqual([refused.status, refused.body], [200, { view: null }], JSON.stringify(by));
  }
  assert.equal(w.asked.filter((body) => body.workspaceId !== undefined).length, 1, "the links come over once");
});

test("a link's token from one workspace opens nothing in another", async () => {
  await held("Plan");
  const [{ token }] = (await workspaceClient(w.env, "wTeam").shareLinks.list({ by: "unora" })).links;
  assert.match((await open({ token })).view.text, /^# Plan/);
  await w.openWorkspace("wElse", "else", "shared");
  assert.deepEqual(await open({ token: token.replace(".wTeam.", ".wElse.") }), { view: null });
});

test("the team's link sends a member to the note, and says nothing to anybody else", async () => {
  const link = await held("Team", { audience: "members" });
  assert.deepEqual(await open(link, "lee"), { view: { opens: "place", path: PLAN, kind: "note", workspace: "team" } });
  assert.deepEqual(await open(link), { view: null });
  const secret = await held("Pay", { audience: "members", entryPath: "areas/private/pay.md" });
  w.team.rows.putRules({ ...w.team.rows.rules("member"), notes: [{ path: "areas/private/pay.md", visibility: "private" }] });
  assert.deepEqual(await open(secret, "lee"), { view: null }, "a note they can't read is no place to send them");
});

test("somebody who can edit the note is told where it is, by their own sign-in", async () => {
  const link = await held("Plan");
  const { view } = await open(link, "kim");
  assert.deepEqual([view.mayEdit, view.path, view.workspace], [true, PLAN, "team"]);
  const reader = (await open(link, "lee")).view;
  assert.deepEqual([reader.mayEdit, reader.path, reader.workspace], [false, "plan.md", null]);
});

test("only the app opens a link as somebody, and a sign-in that no longer holds is said, not ignored", async () => {
  const link = await held("Team", { audience: "members" });
  assert.equal((await post("/share/open", link, { as: "leeAi" })).status, 403);
  assert.equal((await post("/share/open", link, { token: "gone" })).status, 401);
  assert.equal((await post("/share/picture", { ...link, leaf: SHOWN }, { as: "leeAi" })).status, 403);
});

test("a link made for an address opens for whoever confirmed it, and for nobody else", async () => {
  const link = await held("For Lee", { audience: "named", person: { kind: "email", id: "lee@home.example" }, recipient: "lee@home.example" });
  assert.deepEqual(await open(link), { view: null });
  w.emails = ["kim@home.example"];
  assert.deepEqual(await open(link, "kim"), { view: null });
  w.emails = ["lee@home.example"];
  const { view } = await open(link, "lee");
  assert.match(view.text, /^# Plan/);
  assert.equal(view.openToAnyone, false, "so the app takes it off the screen with their sign-in");
  assert.equal(w.asked.filter((body) => body.reader !== undefined).every((body) => Object.keys(body).length === 1), true);
  // It is that account's from then on.
  w.emails = ["lee@home.example"];
  assert.deepEqual(await open(link, "kim"), { view: null });
});

test("a link gives the pictures its note shows, and no other picture of the workspace", async () => {
  const link = await held("Plan");
  const got = await post("/share/picture", { ...link, leaf: SHOWN });
  assert.equal(got.status, 200);
  assert.deepEqual(got.bytes, PNG);
  assert.deepEqual([got.headers.get("content-type"), got.headers.get("cache-control"), got.headers.get("x-content-type-options"), got.headers.get("access-control-allow-origin")], ["image/png", "no-store", "nosniff", "*"]);
  w.read.length = 0;
  for (const body of [{ ...link, leaf: HIDDEN }, { ...link, leaf: "../notes/x.png" }, { ...link, leaf: "notes.md" }, { ...link }, { token: "f".repeat(64), leaf: SHOWN }, { ...link, leaf: SHOWN, path: "areas/plans/other.md" }]) {
    assert.equal((await post("/share/picture", body)).status, 404, JSON.stringify(body));
  }
  const team = await held("Team", { audience: "members" });
  assert.equal((await post("/share/picture", { ...team, leaf: SHOWN }, { as: "lee" })).status, 404, "the team's link gives no content");
  assert.deepEqual(w.read, []);
});

test("a card says a link's title, what it opens and its page's cover, and every absence is one answer", async () => {
  const link = await held("Plan", { slug: "plan" });
  await held("Launch", { slug: "launch", entryPath: PAGE, cover: COVER });
  await held("Form", { slug: "form", collect: true, entryPath: "areas/plans/other.md" });
  await held("Hidden", { slug: "hidden", showTitle: false, entryPath: "bots/nora/atlas/about.md" });
  await held("Plans", { audience: "members", entryKind: "folder", entryId: null, entryPath: "areas/plans" });
  await held("Launch day", { audience: "members", entryPath: PAGE, cover: COVER });
  const card = async (path, body) => (await post(path, body)).body;

  const plan = await card("/share/preview", link);
  assert.deepEqual([plan.title, plan.openToAnyone, plan.cover], ["Plan", true, null]);
  assert.match(plan.card, /^note-[a-z]+$/);
  assert.deepEqual(await card("/share/short", { handle: "team", slug: "plan" }), { title: "Plan", cardVersion: null, cover: false, card: plan.card });
  assert.equal((await card("/share/short", { handle: "team", slug: "form" })).card, "form");
  assert.deepEqual(await card("/share/short", { handle: "team", slug: "about" }), { title: "About us", cardVersion: null, cover: false, card: null });
  await card("/share/short", { handle: "team", slug: "about", routePath: "about/us" });
  assert.equal(w.asked.at(-1).home.routePath, "about/us", "a website's page may be deeper than one name");
  const launch = await card("/share/short", { handle: "team", slug: "launch" });
  assert.match(launch.cardVersion, /^[0-9a-f]{8}-w$/);
  assert.equal(launch.cover, true);
  assert.equal((await workspaceClient(w.env, "wTeam").shareLinks.card({ slug: "launch" })).card.token, undefined, "only a page found by its address says where its cover is");
  assert.deepEqual((await post("/share/short/card", { handle: "team", slug: "launch" })).bytes, PNG);

  // A note's own address: the team's link alone, with the address of its cover.
  const at = await card("/share/note", { slug: "team", path: PAGE });
  assert.deepEqual([at.title, at.cover, at.children], ["Launch day", launch.cardVersion, []]);
  assert.deepEqual((await post("/share/card", { token: at.cardToken })).bytes, PNG);
  assert.deepEqual(await open({ token: at.cardToken }), { view: null }, "the address of a cover opens nothing");
  const folder = await card("/share/note", { slug: "team", path: "areas/plans" });
  assert.deepEqual([folder.card, folder.cardToken, folder.children.length], ["folder", null, 3]);

  const none = { title: null, cardToken: null, children: [], cover: null, card: null };
  for (const body of [{ slug: "team", path: PLAN }, { slug: "team", path: "areas/none.md" }, { slug: "nobody", path: PAGE }, { slug: "team" }, {}]) assert.deepEqual(await card("/share/note", body), none, JSON.stringify(body));
  for (const body of [{ token: "f".repeat(64) }, { token: "no" }, {}]) assert.deepEqual(await card("/share/preview", body), { title: null, openToAnyone: false, cover: null, card: null });
  for (const slug of ["hidden", "none"]) assert.deepEqual(await card("/share/short", { handle: "team", slug }), { title: null, cardVersion: null, cover: false, card: null });
  for (const [path, body] of [["/share/card", link], ["/share/card", {}], ["/share/card", { handle: "team", slug: "launch" }], ["/share/short/card", { handle: "team", slug: "plan" }], ["/share/short/card", { handle: "team", slug: "about" }]]) assert.equal((await post(path, body)).status, 404, path);
});

test("when nothing can say, the answer is a failure and never \"no such link\"", async () => {
  const link = await held("Plan", { slug: "plan" });
  w.down = true;
  for (const [path, body] of [["/share/open", link], ["/share/preview", link], ["/share/card", link], ["/share/short", { handle: "team", slug: "plan" }], ["/share/note", { slug: "team", path: PAGE }], ["/share/open", { handle: "team", slug: "plan" }], ["/share/picture", { ...link, leaf: SHOWN }]]) assert.equal((await post(path, body)).status, 503, path);
  w.down = false;
  assert.match((await open(link)).view.text, /^# Plan/, "and the links come over when they can");
});

test("a workspace whose notes are not on its object yet says so, and nothing a stranger could guess tells it from nobody", async () => {
  const link = await held("Plan", { slug: "plan" });
  const [{ token }] = (await workspaceClient(w.env, "wTeam").shareLinks.list({ by: "unora" })).links;
  w.team.rows.home = () => "bucket";
  const made = new Request("https://gateway.test/share/open", { method: "POST", body: JSON.stringify({ token: "c".repeat(64) }) });
  const home = { shareHome: async () => ({ workspaceId: "wNowhereYet", slug: null, website: null }) };
  assert.equal((await handleShareLinks(made, w.env, "/share/open", { controlPlane: home })).status, 503, "an older link the control plane still knows is waiting, not gone");
  for (const [path, body] of [["/share/open", { token }], ["/share/preview", { token }], ["/share/card", { token }], ["/share/picture", { token, leaf: SHOWN }], ["/share/open", link]]) assert.equal((await post(path, body)).status, 503, path);
  const told = async (path, body) => { const { status, bytes } = await post(path, body); return [status, new TextDecoder().decode(bytes)]; };
  for (const [path, body] of [["/share/note", { path: PAGE }], ["/share/note", { path: `${PAGE}\0` }], ["/share/short", { slug: "plan" }], ["/share/short/card", { slug: "plan" }]]) {
    const [real, nobodys] = path === "/share/note" ? [{ slug: "team", ...body }, { slug: "nobody", ...body }] : [{ handle: "team", ...body }, { handle: "nobody", ...body }];
    assert.deepEqual(await told(path, real), await told(path, nobodys), path);
  }
});

test("a picture whose storage can't be opened is not a picture that is not there", async () => {
  const link = await held("Plan");
  await open(link);
  const env = { ...w.env, GATEWAY_SECRET: undefined };
  const ask = async (given) => (await handleShareLinks(new Request("https://gateway.test/share/picture", { method: "POST", body: JSON.stringify({ ...link, leaf: SHOWN }) }), given, "/share/picture")).status;
  assert.deepEqual([await ask(w.env), await ask(env)], [200, 503]);
});

test("a token naming a workspace that never was is no link, and an old token nobody made leaves nothing behind", async () => {
  assert.deepEqual(await open({ token: `cst1.wNever.${"a".repeat(43)}` }), { view: null });
  assert.equal((await post("/share/card", { token: `cst1.wNever.${"a".repeat(43)}` })).status, 404);
  for (const path of ["a\0", "areas\0"]) assert.deepEqual(await open({ ...(await held("Plan")), path }), { view: null });
  const asked = [];
  const sql = { exec: (query) => { asked.push(query); return { toArray: () => [] }; } };
  const answer = serveShareIndex(sql, SHARE_INDEX_OPS.GET, { tokenHash: "a".repeat(64) });
  assert.deepEqual(await answer.json(), { workspaceId: null });
  assert.ok(asked.every((query) => query.startsWith("SELECT")), "an ask writes nothing");
});

test("a reader whose sign-in can't be checked is told so, not that it is bad", async () => {
  const link = await held("Plan");
  const ask = async (resolveSession) => (await handleShareLinks(new Request("https://gateway.test/share/open", { method: "POST", headers: { authorization: `Bearer ${"b".repeat(40)}` }, body: JSON.stringify(link) }), w.env, "/share/open", { controlPlane: { resolveSession } })).status;
  assert.equal(await ask(async () => { throw new ControlPlaneError("timed out"); }), 503);
  assert.equal(await ask(async () => null), 401);
});

test("whether a note stays inside the workspace counts its links, where that is asked", async () => {
  await held("Plan");
  await held("Team", { audience: "members", entryPath: "areas/plans/other.md" });
  const { outside } = workspaceClient(w.env, "wTeam").grantFacts;
  assert.equal(Object.hasOwn(await outside(PLAN), "linked"), false);
  assert.deepEqual([(await outside(PLAN, true)).linked, (await outside("areas/plans/other.md", true)).linked], [true, false]);
});

test("these answer a POST of a small JSON body, and a browser's question about one", async () => {
  for (const path of SHARE_PATHS) {
    assert.equal((await post(path, null, { method: "GET" })).status, 405, path);
    assert.equal((await post(path, null, { method: "OPTIONS" })).status, 204, path);
    for (const body of ["", "[]", "nope", JSON.stringify({ token: "x".repeat(9_000) })]) assert.equal((await post(path, body)).status, 400, path);
  }
  assert.deepEqual(w.asked, []);
});
