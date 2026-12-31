/**
 * The bench-world door (`src/benchWorld/`): invented workspaces and people for Tex's replay, made, filled, read back
 * and dropped over HTTP, every call in the bench's own namespace. The adversarial half proves a world can never reach
 * a real workspace or person, and a real token never reaches a world.
 *
 * Sabotage record (temporary local edits, reverted; each fails the named test):
 *   `throughGateway` runs `/mcp` in `env`, not `benchEnvOf(env)`    -> "a world's grant searches its own notes ..." and
 *                                                                     four more fail: a world grant resolves nowhere real
 *   `worldToken` accepts any object token                           -> "a real person's token is refused ..." fails
 *   `rulesFor` makes held-back notes team                            -> "a held-back note ..." fails
 *   `verifyWorldToken` lets any repository in                         -> "only tex's runs ..." fails
 *   `routed` ignores `WORLD_CONTROL_PLANE`                           -> "a world's text may start ..." and "shares ... by
 *                                                                     handle" fail
 *   `setUpWorldWorkspace` seeds no access set                        -> "shares ... by handle" fails (NOT_READY)
 *   `worldEnvOf` sets no `WORLD_BUCKETS`                              -> "a held change is kept ..." fails (the bucket
 *                                                                     a world's binding names does not resolve)
 *   `NEVER_PUT` empty, or with a scheduled turn's client             -> "a person object holds ..." fails
 *   `noteTexts` reads no Tex notes                                   -> "a note Tex writes in its own store ..." fails
 *   a world personal workspace has no `tex` folder                   -> the same fails (the note goes to the control
 *                                                                     plane's note-id lookup, which a world lacks)
 *   `worldControlPlane` answers no mail route                        -> "... Gmail stand-in ..." and "... calendar
 *                                                                     stand-in ..." fail
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import worker from "../src/index.js";
import { handleBenchWorld, WORLD_GATEWAY_PATH, WORLD_PATH } from "../src/benchWorld/route.js";
import { checkPlan, PlanRefused, worldPrefix } from "../src/benchWorld/world.js";
import { AUDIENCE, verifyWorldToken } from "../src/benchWorld/oidc.js";
import { worldControlPlane, WORLD_CONTROL_PLANE } from "../src/benchWorld/controlPlane.js";
import { fakeAi, namespace } from "./benchObjects.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { benchCall, benchToken, setUpPerson, setUpWorkspace } from "../src/searchBench/setup.js";
import { noteIdOf } from "../src/searchBench/world.js";
import { benchEnvOf } from "../src/searchBench/env.js";
import { personRows, sessionFor } from "../src/workspaceStore/personRows.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { matcherOf } from "../src/benchWorld/google.js";
import { workspaceClient } from "../src/workspaceStore/api.js";

const ORIGIN = "https://mcp.example.test";
const quiet = (work) => async (...args) => { if (process.env.LOUD) return await work(...args);
  const log = console.log;
  console.log = () => {};
  try {
    return await work(...args);
  } finally {
    console.log = log;
  }
};

/**
 * A deployment: its real namespace (one real workspace, `acme`, with a secret note, and its person Rae with a live
 * token) and its bench namespace, empty. Both namespaces hold the gateway's object class; only which one an
 * environment names as `WORKSPACE_STORE` decides what it can open.
 */
async function deployment() {
  const ai = fakeAi();
  const real = { BENCH_WORLD: true, GATEWAY_SECRET: "real-gateway-secret-0123456789abcdef", CONTROL_PLANE_URL: "https://control.example.invalid", CONTROL_PLANE_SECRET: "c".repeat(40), SEARCH_SUBREQUEST_BUDGET: "600", AI: ai };
  real.WORKSPACE_STORE = namespace(real);
  real.SEARCH_BENCH = real.WORKSPACE_STORE;
  // The real workspace and person, set up as the search bench's local world sets one up.
  const files = ["plans/merger.md"];
  const rules = { etag: "r1", accessVersion: 1, folders: [], notes: [] };
  await setUpWorkspace(real, { workspaceId: "ws_acme_real", name: "acme", kind: "personal", files, rules, members: [{ userId: "user_rae", personalWorkspaceId: "ws_acme_real", role: "owner", groups: [], at: 1 }] });
  const stub = real.WORKSPACE_STORE.get(real.WORKSPACE_STORE.idFromName("workspace:ws_acme_real"));
  await stub.fetch(new Request("https://tex-store.internal/put", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "put", key: `notes/${await noteIdOf("acme", files[0])}.md`, options: {} })) }, body: "# Merger\n\nZebracorn merger closes Friday. Secret.\n" }));
  const realToken = await setUpPerson(real, { personalWorkspaceId: "ws_acme_real", userId: "user_rae", reach: [{ workspaceId: "ws_acme_real", slug: "acme", kind: "personal", role: "owner", groups: [], at: 1 }] });
  await stub.fetch(new Request("https://tex-store.internal/x", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.search.build" })) }, body: JSON.stringify({ workspaceId: "ws_acme_real" }) }));

  const env = { GATEWAY_SECRET: real.GATEWAY_SECRET, CONTROL_PLANE_URL: real.CONTROL_PLANE_URL, CONTROL_PLANE_SECRET: real.CONTROL_PLANE_SECRET, SEARCH_SUBREQUEST_BUDGET: "600", AI: ai, WORKSPACE_STORE: real.WORKSPACE_STORE };
  env.SEARCH_BENCH = namespace(env);
  const { ctx, settle } = createWorkerCtx();
  const gateway = (request, e) => worker.fetch(request, e, ctx);
  const door = quiet(async (body, { token = "dev-grant-token-0123456789abcdef", developer = async () => true, path = WORLD_PATH } = {}) => {
    const request = new Request(`${ORIGIN}${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const response = await handleBenchWorld(request, env, ctx, { gateway, developer, verify: async () => ({ refused: "no" }) });
    await settle();
    return { status: response.status, body: await response.json().catch(() => null) };
  });
  return { env, real, realToken, ctx, settle, gateway, door };
}

const rpc = (name, args) => JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
const textOf = (body) => (body?.result?.content ?? []).map((block) => block.text ?? "").join("\n");

/** One MCP call through `path` (the world's gateway, or the deployment's own `/mcp`) with `token`. */
async function mcp(d, { token, path, name = "search_notes", args, viaWorker = false }) {
  return await quiet(async () => {
    const request = new Request(`${ORIGIN}${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: rpc(name, args) });
    const response = viaWorker ? await worker.fetch(request, d.env, d.ctx) : await handleBenchWorld(request, d.env, d.ctx, { gateway: d.gateway, developer: async () => false });
    await d.settle();
    const body = await response.json().catch(() => null);
    return { status: response.status, body, text: textOf(body), isError: body?.result?.isError === true };
  })();
}

const WORLD = "0123456789abcdef0123456789abcdef";
const OTHER = "fedcba9876543210fedcba9876543210";
const plan = (world = WORLD) => ({
  op: "create",
  world,
  workspaces: [
    { name: "maya", kind: "personal", notes: { "notes/kayak.md": "# Kayak\n\nMaya's kayak trip, paddles and tide table.\n" } },
    { name: "sam", kind: "personal", notes: { "diary/dream.md": "# Dream\n\nSam's private kayak dream.\n" } },
    { name: "club", kind: "shared", notes: { "events/quiz.md": "# Quiz\n\nQuiz night kayak raffle.\n", "money/treasurer.md": "# Treasurer\n\nKayak fund balance, treasurer only.\n" }, heldBack: ["money/treasurer.md"] },
  ],
  people: [
    { name: "maya", personal: "maya", memberships: [{ workspace: "club", role: "member" }], grants: [{ clientId: "context_texts" }, { clientId: "bench-claude", scopes: ["context:read"] }] },
    { name: "sam", personal: "sam", memberships: [{ workspace: "club", role: "owner" }], grants: [{ clientId: "context_texts" }] },
  ],
});
const tokenOf = (created, person, clientId = "context_texts") => created.people[person].grants.find((g) => g.clientId === clientId).token;
const searchAs = (d, token, query, context = undefined) => mcp(d, { token, path: `${WORLD_GATEWAY_PATH}/mcp`, args: { query, ...(context ? { context } : {}) } });

test("create makes a world: ids under the world's prefix, a token per grant, a snapshot of its notes", async () => {
  const d = await deployment();
  const { status, body } = await d.door(plan());
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.gateway, `${ORIGIN}${WORLD_GATEWAY_PATH}`);
  for (const w of Object.values(body.workspaces)) assert.ok(w.workspaceId.startsWith(worldPrefix(WORLD)), w.workspaceId);
  assert.equal(body.people.maya.grants.length, 2);
  assert.ok(body.people.maya.grants.every((g) => g.token.startsWith(`cat1.${worldPrefix(WORLD)}maya.`)));
  assert.ok(body.expiresAt > Date.now() + 50 * 60_000 && body.expiresAt <= Date.now() + 60 * 60_000);
  const text = body.people.maya.grants.find((g) => g.clientId === "context_texts");
  assert.ok(text.expiresAt <= Date.now() + 15 * 60_000, "a text's session lives fifteen minutes");
  assert.deepEqual(Object.keys(body.snapshot.club).sort(), ["events/quiz.md", "money/treasurer.md"]);
});

test("a world's grant searches its own notes through the world's gateway, as its person", async () => {
  const d = await deployment();
  const created = (await d.door(plan())).body;
  const answer = await searchAs(d, tokenOf(created, "maya"), "kayak");
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.match(answer.text, /notes\/kayak\.md/);
  assert.match(answer.text, /events\/quiz\.md/);
});

test("Tex's MCP door answers a world's text grant, as Tex's Worker calls it over its binding", async () => {
  const d = await deployment();
  const created = (await d.door(plan())).body;
  const answer = await mcp(d, { token: tokenOf(created, "maya"), path: `${WORLD_GATEWAY_PATH}/tex-mcp/call`, args: { query: "kayak" } });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.match(answer.text, /kayak\.md/);
  // A fresh text grant for the same person, as a run longer than fifteen minutes asks for one.
  const fresh = await d.door({ op: "grant", world: WORLD, person: "maya" });
  assert.equal(fresh.status, 200, JSON.stringify(fresh.body));
  assert.equal((await searchAs(d, fresh.body.token, "kayak")).status, 200);
});

test("a world's text may start the built-in model, with no control plane, and its spend is recorded nowhere", async () => {
  const d = await deployment();
  const created = (await d.door(plan())).body;
  const action = (args) => mcp(d, { token: tokenOf(created, "maya"), path: `${WORLD_GATEWAY_PATH}/tex-mcp/action`, name: "tex_model", args });
  const started = await action({ op: "start", purpose: "texted-turn" });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  assert.equal(started.isError, false, started.text);
  assert.equal(started.body.result.structuredContent?.allowed ?? JSON.parse(started.text).allowed, true, started.text);
});

test("a world's control plane answers only for a world's workspace, and refuses what it does not know", async () => {
  const d = await deployment();
  await d.door(plan());
  const answer = worldControlPlane({ ...d.env, WORKSPACE_STORE: d.env.SEARCH_BENCH });
  for (const expectedWorkspaceId of ["ws_acme_real", "wb0_0123456789ab_club", "wx_0123_short", `${worldPrefix(WORLD)}maya/x`, undefined]) {
    assert.equal(await answer("/gateway/builtin-model", { expectedWorkspaceId }), null, String(expectedWorkspaceId));
  }
  const maya = `${worldPrefix(WORLD)}maya`;
  assert.deepEqual(await answer("/gateway/builtin-model", { expectedWorkspaceId: maya }), { verdict: { allowed: true, remaining: 1000 } });
  assert.equal(await answer("/gateway/binding", { expectedWorkspaceId: maya }), null, "anything else is not answered");
  const { resolved } = await answer("/gateway/privacy", { expectedWorkspaceId: maya, op: "resolveHandles", handles: ["@sam", "@rae", "@nobody", "@../acme"] });
  assert.deepEqual(resolved.map((r) => r.grantee), [{ kind: "user", id: `user_${worldPrefix(WORLD)}sam` }, null, null, null]);
  // The deployment's own environment never carries it.
  assert.equal(d.env[WORLD_CONTROL_PLANE], undefined);
});

/** Maya's Gmail and calendar stand-in: invented mail and events. */
const MAYA_GOOGLE = {
  address: "maya@world.example",
  mail: [
    { id: "boat1", from: "Harbour Office <office@harbour.example>", subject: "Kayak slip renewal", date: "2026-11-20T15:00:00Z", body: "Your kayak slip renews on 1 December. Reply to confirm." },
    { id: "news1", from: "Bakery <hello@bakery.example>", subject: "Sourdough Saturday", date: "2026-11-21T09:00:00Z", body: "Fresh loaves this weekend." },
  ],
  events: [{ id: "paddle", title: "Paddle at the lake", start: "2026-12-02T10:00:00-05:00", end: "2026-12-02T12:00:00-05:00", location: "North dock" }],
};
const googlePlan = () => {
  const p = plan();
  p.people[0] = { ...p.people[0], timeZone: "America/New_York", google: MAYA_GOOGLE };
  return p;
};
const asMaya = (d, created, name, args) => mcp(d, { token: tokenOf(created, "maya"), path: `${WORLD_GATEWAY_PATH}/mcp`, name, args });

test("a world's Gmail query matches as Gmail's does, for the operators a stand-in answers", () => {
  const m = { from: "Harbour Office <office@harbour.example>", to: ["maya@world.example"], cc: [], subject: "Kayak slip renewal", body: "Renews on 1 December.", date: "2026-11-20T15:00:00.000Z" };
  const hit = (query) => matcherOf(query)(m);
  for (const query of ["kayak", "KAYAK renewal", "from:harbour", "subject:slip", '"slip renewal"', "kayak OR canoe", "{canoe kayak}", "-canoe", "after:2026/11/19", "before:2026/11/21", "in:inbox kayak"]) assert.equal(hit(query), true, query);
  for (const query of ["canoe", "kayak canoe", "from:bakery", "-kayak", '"renewal slip"', "after:2026/11/21", "to:sam"]) assert.equal(hit(query), false, query);
});

test("a world person's Gmail stand-in is searched and read as their live mail", async () => {
  const d = await deployment();
  const created = (await d.door(googlePlan())).body;
  const found = await asMaya(d, created, "search_email", { query: "from:harbour kayak" });
  assert.equal(found.isError, false, found.text);
  assert.match(found.text, /email:maya@world\.example\/boat1/);
  assert.doesNotMatch(found.text, /Sourdough/);
  const read = await asMaya(d, created, "read_email", { id: "email:maya@world.example/boat1" });
  assert.match(read.text, /renews on 1 December/);
  // Sam was given no stand-in: nothing is connected, and Maya's mail is never his.
  const sams = await mcp(d, { token: tokenOf(created, "sam"), path: `${WORLD_GATEWAY_PATH}/mcp`, name: "search_email", args: { query: "kayak" } });
  assert.doesNotMatch(sams.text, /boat1|slip renewal/);
});

test("a world person's calendar stand-in is read, changed, and the change is in the outbox", async () => {
  const d = await deployment();
  const created = (await d.door(googlePlan())).body;
  const day = await asMaya(d, created, "read_calendar", { date: "2026-12-02" });
  assert.equal(day.isError, false, day.text);
  assert.match(day.text, /Paddle at the lake/);
  assert.match(day.text, /10:00/, "drawn in the person's own time zone");
  // A change as the control plane is asked for it once the gate let it go (a Tex turn's, `calendarGate.js`): a check
  // changes nothing, the change itself lands on the calendar and in the outbox.
  const answer = worldControlPlane(benchEnvOf(d.env));
  const maya = `${worldPrefix(WORLD)}maya`;
  const change = { action: "create", title: "Fix the rudder", start: "2026-12-03T09:00:00-05:00", end: "2026-12-03T10:00:00-05:00" };
  assert.deepEqual(await answer("/gateway/calendar/event", { expectedWorkspaceId: maya, change, check: true }), { ok: true, calendar: MAYA_GOOGLE.address, guests: [] });
  assert.doesNotMatch((await asMaya(d, created, "read_calendar", { date: "2026-12-03" })).text, /Fix the rudder/, "a check changes nothing");
  assert.equal((await answer("/gateway/calendar/event", { expectedWorkspaceId: maya, change })).ok, true);
  const cancel = { action: "cancel", title: "Paddle at the lake", start: "2026-12-02T10:00:00-05:00" };
  assert.equal((await answer("/gateway/calendar/event", { expectedWorkspaceId: maya, change: { ...cancel, title: "No such event" } })).refused, "not_found");
  assert.equal((await answer("/gateway/calendar/event", { expectedWorkspaceId: maya, change: cancel })).ok, true);
  assert.doesNotMatch((await asMaya(d, created, "read_calendar", { date: "2026-12-02" })).text, /Paddle at the lake/);
  // An email's check names the sender; the email itself is kept, never sent.
  const email = { to: ["office@harbour.example"], subject: "Slip renewal", body: "Confirmed, thank you." };
  assert.deepEqual(await answer("/gateway/email/send", { expectedWorkspaceId: maya, email, check: true }), { ok: true, from: MAYA_GOOGLE.address });
  assert.equal((await answer("/gateway/email/send", { expectedWorkspaceId: maya, email: { ...email, from: "someone@else.example" } })).refused, "not_their_address");
  assert.deepEqual(await answer("/gateway/email/send", { expectedWorkspaceId: maya, email }), { ok: true, from: MAYA_GOOGLE.address });
  assert.match((await asMaya(d, created, "read_calendar", { date: "2026-12-03" })).text, /Fix the rudder/);
  const { body } = await d.door({ op: "changes", world: WORLD, outbox: { maya: 0, sam: 0 } });
  assert.deepEqual(body.outbox.maya.map((entry) => entry.kind), ["calendar", "calendar", "email"], JSON.stringify(body));
  assert.equal(body.outbox.maya[0].change.title, "Fix the rudder");
  assert.equal(body.outbox.maya[2].email.subject, "Slip renewal");
  assert.deepEqual(body.outbox.sam, []);
  const later = (await d.door({ op: "changes", world: WORLD, outbox: { maya: body.outbox.maya.at(-1).seq } })).body;
  assert.deepEqual(later.outbox.maya, []);
});

test("a held change is kept in the world's own object, the bucket a world's binding names never being reached", async () => {
  const d = await deployment();
  const created = (await d.door(googlePlan())).body;
  // Asked outside a Tex turn, the change waits for the person's yes: its pending approval is written to the bucket.
  const held = await asMaya(d, created, "calendar_event", { action: "create", title: "Fix the rudder", start: "2026-12-03T09:00:00-05:00", end: "2026-12-03T10:00:00-05:00" });
  assert.match(held.text, /must approve this exact change/, JSON.stringify(held.body));
  const kept = await workspaceClient(benchEnvOf(d.env), `${worldPrefix(WORLD)}maya`).bodies.list({ prefix: ".context/approvals/" });
  assert.equal(kept.objects.length, 1, "kept beside the world's notes");
  assert.deepEqual((await d.door({ op: "changes", world: WORLD, outbox: { maya: 0 } })).body.outbox.maya, [], "a held change changed nothing");
});

test("a note written through a world's gateway is saved, saved again, and read back, its backup copy in the same object", async () => {
  const d = await deployment();
  const created = (await d.door(plan())).body;
  const write = (body) => asMaya(d, created, "write_note", { path: "notes/rudder.md", content: body });
  assert.equal((await write("# Rudder\n\nFirst.\n")).isError, false);
  const second = await write("# Rudder\n\nSecond.\n");
  assert.equal(second.isError, false, second.text);
  assert.match((await asMaya(d, created, "read_note", { path: "notes/rudder.md" })).text, /Second\./);
  const { body } = await d.door({ op: "changes", world: WORLD, since: { maya: created.snapshot.maya } });
  assert.deepEqual(body.changes.maya.added.map((note) => note.path), ["notes/rudder.md"]);
});

test("a world person holds a check-in's and a routine's grant, each answered as its own session over Tex's door", async () => {
  const d = await deployment();
  const p = plan();
  p.people[0] = { ...p.people[0], grants: [...p.people[0].grants, { clientId: "context_heartbeat" }, { clientId: "context_routines" }] };
  const created = (await d.door(p)).body;
  for (const clientId of ["context_heartbeat", "context_routines"]) {
    const answer = await mcp(d, { token: tokenOf(created, "maya", clientId), path: `${WORLD_GATEWAY_PATH}/tex-mcp/action`, name: "tex_session", args: {} });
    assert.equal(answer.isError, false, answer.text);
    assert.equal(answer.body.result.structuredContent.session.actorClientId, clientId);
    assert.equal(answer.body.result.structuredContent.session.workspaceId, `${worldPrefix(WORLD)}maya`);
  }
  // A group chat's grant stays the control plane's, which a world does not have.
  const group = plan();
  group.people[0] = { ...group.people[0], grants: [{ clientId: "context_texts_group" }] };
  assert.equal((await d.door(group)).status, 400);
});

test("a person object holds the grant of one of Tex's scheduled turns, answers its session, and nobody puts a texting one there", () => {
  const people = personRows(durableSqlite().sql);
  people.pin("u_p");
  people.setHome("object");
  people.put("reach", [{ workspaceId: "ws_p", slug: "pat", kind: "personal", role: "owner", groups: [], rowNames: ["#0190aaaa-0000-7000-8000-00000000000a"], at: 1 }]);
  const row = (clientId, hash) => ({ grantId: `g_${clientId}`, clientId, clientName: clientId, workspaceId: "ws_p", scopes: ["context:read"], tokenHash: hash.repeat(64), refreshHash: "f".repeat(64), expiresAt: Date.now() + 60_000, status: "active", at: 1 });
  ["context_heartbeat", "context_routines", "context_dreams", "context_housekeeping"].forEach((clientId, at) => {
    const hash = "abcd"[at];
    assert.equal(people.put("connections", [row(clientId, hash)]).kept, 1, clientId);
    const session = sessionFor(people, hash.repeat(64));
    assert.deepEqual([session.clientId, session.actorUserId, session.defaultWorkspaceId], [clientId, "u_p", "ws_p"]);
    // A background turn holds none of the names the person answers to, as the control plane's session gives it none.
    assert.equal(session.workspaces[0].grantedNames, undefined);
    // Its token is never refreshed, so one past its time has ended.
    assert.deepEqual(people.ended([`g_${clientId}`], Date.now() + 120_000).ended, [`g_${clientId}`]);
    assert.equal(sessionFor(people, hash.repeat(64), Date.now() + 120_000), null);
  });
  for (const clientId of ["context_texts", "context_texts_group"]) assert.throws(() => people.put("connections", [row(clientId, "e")]), /stays with the control plane/, clientId);
});

test("a note Tex writes in its own store (a reminder under tex/routines/) is in changes, beside the person's notes", async () => {
  const d = await deployment();
  const created = (await d.door(plan())).body;
  const text = "---\nat: 2026-10-09T09:00:00-04:00\n---\n\nCall the harbour office about the slip.\n";
  const wrote = await mcp(d, { token: tokenOf(created, "maya"), path: `${WORLD_GATEWAY_PATH}/tex-mcp/call`, name: "write_note", args: { path: "tex/routines/once/harbour.md", content: text } });
  assert.equal(wrote.isError, false, wrote.text);
  const { body } = await d.door({ op: "changes", world: WORLD, since: { maya: created.snapshot.maya, sam: created.snapshot.sam } });
  const added = body.changes.maya.added;
  assert.deepEqual(added.map((note) => note.path), ["tex/routines/once/harbour.md"], JSON.stringify(body));
  assert.equal(added[0].text, text);
  assert.deepEqual(body.changes.sam.added, [], "another person's Tex notes are theirs alone");
});

test("a personal world's Tex notes (tex/about.md) live in the person's Tex tables, so Tex's desk keeps their keys", async () => {
  const d = await deployment();
  const p = plan();
  p.workspaces[0].notes["tex/about.md"] = "# About Maya\n\nPrefers tide tables to forecasts.\n";
  p.workspaces[1].notes["tex/about.md"] = "# About Sam\n";
  const created = (await d.door(p)).body;
  const token = tokenOf(created, "maya");
  const read = await mcp(d, { token, path: `${WORLD_GATEWAY_PATH}/tex-mcp/call`, name: "read_note", args: { path: "tex/about.md" } });
  assert.equal(read.isError, false, read.text);
  assert.match(read.text, /tide tables/);
  const bench = benchEnvOf(d.env);
  const mayaId = `${worldPrefix(WORLD)}maya`;
  const texNotes = (await benchCall(bench, mayaId, "/bench/tex-notes", {})).notes ?? [];
  assert.equal(texNotes.length, 1, JSON.stringify(texNotes));
  const plain = (await benchCall(bench, mayaId, "/bench/notes", {})).notes ?? [];
  assert.ok(plain.every((note) => !note.text.includes("tide tables")), "a Tex note is not among the workspace's own notes");
  // What Tex's desk does after a turn: it keeps the key only of a note in the person's own Tex tables.
  const learned = await mcp(d, { token, path: `${WORLD_GATEWAY_PATH}/tex-mcp/action`, name: "tex_desk", args: { op: "learn", paths: { about: "tex/about.md" }, old: {} } });
  assert.equal(learned.isError, false, learned.text);
  const desk = JSON.parse(learned.text);
  assert.equal(desk.learned, true, learned.text);
  assert.equal(desk.changed, true, "the desk kept about.md's key");
  // changes reads it back from the Tex tables, under its own path.
  const { body } = await d.door({ op: "changes", world: WORLD, since: { maya: {}, sam: {} } });
  assert.ok(body.changes.maya.added.some((note) => note.path === "tex/about.md" && /tide tables/.test(note.text)), JSON.stringify(body.changes.maya));
});

test("the world's mail answers come from the world only: a real id, or another world's, gets nothing", async () => {
  const d = await deployment();
  await d.door(googlePlan());
  const answer = worldControlPlane(benchEnvOf(d.env));
  assert.equal(await answer("/gateway/email/search", { expectedWorkspaceId: "ws_acme_real", query: "kayak" }), null);
  const other = await answer("/gateway/email/search", { expectedWorkspaceId: `${worldPrefix(OTHER)}maya`, query: "kayak" });
  assert.equal(other.ok, false, "another world's Maya has no stand-in");
  const own = await answer("/gateway/email/search", { expectedWorkspaceId: `${worldPrefix(WORLD)}maya`, query: "kayak" });
  assert.equal(own.results.length, 1);
});

test("a world's owner shares a note with another world person by handle, and a stranger's handle is nobody", async () => {
  const d = await deployment();
  const created = (await d.door(plan())).body;
  const share = (people) => mcp(d, { token: tokenOf(created, "maya"), path: `${WORLD_GATEWAY_PATH}/mcp`, name: "set_visibility", args: { path: "notes/kayak.md", people } });
  const shared = await share([{ who: "@sam", role: "view" }]);
  assert.equal(shared.isError, false, JSON.stringify(shared.body));
  assert.match(shared.text, /with: @sam/);
  // Maya's object now holds Sam's grant, as the gateway's granted read asks it (`grantView.js`).
  const grants = workspaceClient(benchEnvOf(d.env), `${worldPrefix(WORLD)}maya`).grants;
  const view = (userId) => grants.view({ userId, emails: [], path: "notes/kayak.md" });
  assert.equal((await view(`user_${worldPrefix(WORLD)}sam`)).view?.path, "notes/kayak.md");
  assert.equal((await view(`user_${worldPrefix(WORLD)}lee`)).view ?? null, null, "nobody else was granted it");
  const stranger = await share([{ who: "@rae", role: "view" }]);
  assert.equal(stranger.isError, true, stranger.text);
});

test("a held-back note in a shared workspace is not found by a member, and is by its owner", async () => {
  const d = await deployment();
  const created = (await d.door(plan())).body;
  assert.doesNotMatch((await searchAs(d, tokenOf(created, "maya"), "treasurer kayak fund balance")).text, /treasurer\.md/);
  assert.match((await searchAs(d, tokenOf(created, "sam"), "treasurer kayak fund balance")).text, /treasurer\.md/);
});

test("another person's personal workspace in the same world is never searched", async () => {
  const d = await deployment();
  const created = (await d.door(plan())).body;
  const answer = await searchAs(d, tokenOf(created, "maya"), "private kayak dream");
  assert.doesNotMatch(answer.text, /diary\/dream\.md/);
  assert.equal((await searchAs(d, tokenOf(created, "maya"), "kayak", "@sam")).text.includes("dream.md"), false);
});

test("notes puts more notes in, changes lists what differs from a snapshot, drop empties the world", async () => {
  const d = await deployment();
  const created = (await d.door(plan())).body;
  const put = await d.door({ op: "notes", world: WORLD, workspace: "club", notes: { "events/picnic.md": "# Picnic\n\nSaturday picnic by the lake.\n" } });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal(put.body.put, 1);
  // A turn's own write, through the world's gateway as Maya.
  const wrote = await mcp(d, { token: tokenOf(created, "maya"), path: `${WORLD_GATEWAY_PATH}/mcp`, name: "write_note", args: { path: "notes/packing.md", content: "# Packing\n\nDry bags.\n" } });
  assert.equal(wrote.status, 200, JSON.stringify(wrote.body));
  assert.equal(wrote.isError, false, wrote.text);
  const { body } = await d.door({ op: "changes", world: WORLD, since: { maya: created.snapshot.maya, club: created.snapshot.club } });
  assert.deepEqual(body.changes.maya.added.map((n) => n.path), ["notes/packing.md"]);
  assert.match(body.changes.maya.added[0].text, /Dry bags/);
  assert.deepEqual(body.changes.club.added.map((n) => n.path), ["events/picnic.md"]);
  assert.deepEqual(body.changes.club.changed, []);
  const dropped = await d.door({ op: "drop", world: WORLD, workspaces: ["maya", "sam", "club"] });
  assert.equal(dropped.body.dropped, 3);
  const after = await searchAs(d, tokenOf(created, "maya"), "kayak");
  assert.equal(after.status, 401, "a dropped world's grant resolves to nobody");
});

/* ----------------------------------- adversarial ----------------------------------- */

test("a world's token opens nothing real: refused at the deployment's own /mcp, and its gateway reaches no real note", async () => {
  const d = await deployment();
  const created = (await d.door(plan())).body;
  const own = await mcp(d, { token: tokenOf(created, "maya"), path: "/mcp", args: { query: "zebracorn merger" }, viaWorker: true });
  assert.equal(own.status, 401, "the real namespace holds no world grant");
  for (const context of [undefined, "@acme"]) {
    const answer = await searchAs(d, tokenOf(created, "maya"), "zebracorn merger secret", context);
    assert.doesNotMatch(answer.text, /[Zz]ebracorn|merger\.md/, `context ${context}`);
  }
  // The real workspace's object was never opened from the bench namespace, nor any real id created there.
  assert.ok(![...d.env.SEARCH_BENCH.objects.keys()].some((name) => name.includes("ws_acme_real")));
});

test("a real person's token is refused at the world's gateway, before anything opens", async () => {
  const d = await deployment();
  await d.door(plan());
  // The token works at the deployment's own /mcp (the control for this test).
  const control = await mcp(d, { token: d.realToken, path: "/mcp", args: { query: "zebracorn merger" }, viaWorker: true });
  assert.equal(control.status, 200, JSON.stringify(control.body));
  assert.match(control.text, /merger\.md/);
  const before = d.env.SEARCH_BENCH.objects.size;
  for (const inner of ["/mcp", "/tex-mcp/call", "/tex-mcp/action"]) {
    const answer = await mcp(d, { token: d.realToken, path: `${WORLD_GATEWAY_PATH}${inner}`, args: { query: "zebracorn" } });
    assert.equal(answer.status, 401, inner);
  }
  assert.equal(d.env.SEARCH_BENCH.objects.size, before, "no bench object was opened for a real token");
  // A real token dressed as a world's (the real id in a world-shaped locator) holds no hash in the bench namespace.
  const forged = d.realToken.replace("ws_acme_real", `${worldPrefix(WORLD)}maya`);
  assert.equal((await searchAs(d, forged, "kayak")).status, 401);
});

test("a world's gateway answers only /mcp and Tex's MCP door, and only a world's token", async () => {
  const d = await deployment();
  const created = (await d.door(plan())).body;
  for (const inner of ["/agent", "/tex-lab/bench", "/tex-lab/bench/world", "/oauth/token", "/mcp/../agent"]) {
    const answer = await mcp(d, { token: tokenOf(created, "maya"), path: `${WORLD_GATEWAY_PATH}${inner}`, args: {} });
    assert.ok(answer.status === 404 || answer.status === 401, `${inner}: ${answer.status}`);
  }
  assert.equal((await mcp(d, { token: "not-a-token-at-all-0123456789", path: `${WORLD_GATEWAY_PATH}/mcp`, args: {} })).status, 401);
});

test("one world's grant never reaches another world's workspaces", async () => {
  const d = await deployment();
  const a = (await d.door(plan(WORLD))).body;
  await d.door({ ...plan(OTHER), workspaces: plan(OTHER).workspaces.map((w) => (w.name === "club" ? { ...w, notes: { "events/secret-gala.md": "# Gala\n\nThe other world's zanzibar gala.\n" } } : w)) });
  for (const context of [undefined, "@club"]) assert.doesNotMatch((await searchAs(d, tokenOf(a, "maya"), "zanzibar gala", context)).text, /gala/, `context ${context}`);
});

test("a plan cannot reach outside its world: no ids taken, no foreign workspace, no dot paths", () => {
  const base = plan();
  const bad = [
    { ...base, workspaces: [...base.workspaces, { name: "ws_acme_real", kind: "shared" }] },
    { ...base, people: [{ ...base.people[0], personal: "club" }] },
    { ...base, people: [base.people[0], { ...base.people[1], personal: "maya" }] },
    { ...base, people: [{ ...base.people[0], memberships: [{ workspace: "acme", role: "owner" }] }, base.people[1]] },
    { ...base, people: [{ ...base.people[0], pinned: ["sam"] }, base.people[1]] },
    { ...base, workspaces: [{ ...base.workspaces[0], notes: { "../escape.md": "x" } }, ...base.workspaces.slice(1)] },
    { ...base, workspaces: [{ ...base.workspaces[0], notes: { ".context/collaboration/x.md": "x" } }, ...base.workspaces.slice(1)] },
    { ...base, people: [{ ...base.people[0], grants: [{ clientId: "context_texts", scopes: ["context:admin"] }] }, base.people[1]] },
    // A personal workspace named other than its person: a handle or `grant` would find nobody.
    { ...base, workspaces: [{ ...base.workspaces[0], name: "maya-home" }, ...base.workspaces.slice(1)], people: [{ ...base.people[0], personal: "maya-home" }, base.people[1]] },
    { ...base, people: [{ ...base.people[0], google: { address: "not an address" } }, base.people[1]] },
    { ...base, people: [{ ...base.people[0], google: { address: "m@x.example", mail: [{ from: "a", subject: "s", date: "never", body: "" }] } }, base.people[1]] },
    { ...base, people: [{ ...base.people[0], google: { address: "m@x.example", events: [{ title: "t", start: "2026-12-02", end: "2026-12-02T10:00:00Z" }] } }, base.people[1]] },
  ];
  for (const [i, input] of bad.entries()) assert.throws(() => checkPlan(WORLD, input), PlanRefused, `case ${i}`);
  const ok = checkPlan(WORLD, base);
  const ids = [...ok.workspaces.map((w) => w.workspaceId), ...ok.people.flatMap((p) => [p.personalWorkspaceId, ...p.reach.map((r) => r.workspace.workspaceId)])];
  assert.ok(ids.every((id) => id.startsWith(worldPrefix(WORLD))), ids.join(", "));
});

test("a world's grant expires: after its minutes it resolves to nobody", async () => {
  const d = await deployment();
  const created = (await d.door({ ...plan(), ttlMinutes: 1 })).body;
  assert.equal((await searchAs(d, tokenOf(created, "maya"), "kayak")).status, 200);
  const now = Date.now;
  Date.now = () => now() + 2 * 60_000;
  try {
    assert.equal((await searchAs(d, tokenOf(created, "maya"), "kayak")).status, 401);
  } finally {
    Date.now = now;
  }
});

test("the door's ops need a Tex developer or a signed run: no token, a stranger's grant and a bad signature are refused", async () => {
  const d = await deployment();
  assert.equal((await d.door(plan(), { token: "" })).status, 401);
  assert.equal((await d.door(plan(), { developer: async () => false })).status, 403);
  assert.equal((await d.door(plan(), { token: "eyJhbGciOiJSUzI1NiJ9.eyJ4IjoxfQ.c2ln" })).status, 403);
  // Through the deployment's router, where the control plane does not answer: nobody is a developer.
  const response = await quiet(() => worker.fetch(new Request(`${ORIGIN}${WORLD_PATH}`, { method: "POST", headers: { Authorization: "Bearer someone-elses-grant-0123456789" }, body: JSON.stringify(plan()) }), d.env, d.ctx))();
  assert.equal(response.status, 403);
  assert.equal(d.env.SEARCH_BENCH.objects.size, 0, "nothing was made for a refused caller");
});

/* ------------------------------------- OIDC ------------------------------------- */

async function signer() {
  const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = { ...(await crypto.subtle.exportKey("jwk", publicKey)), kid: "k1" };
  const enc = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const sign = async (claims) => {
    const head = `${enc({ alg: "RS256", kid: "k1" })}.${enc(claims)}`;
    const sig = Buffer.from(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(head))).toString("base64url");
    return `${head}.${sig}`;
  };
  return { sign, keys: async () => [jwk] };
}

test("only tex's runs (any ref) and Context's on main are let in by GitHub's token", async () => {
  const { sign, keys } = await signer();
  const now = Date.now();
  const claims = (extra) => ({ iss: "https://token.actions.githubusercontent.com", aud: AUDIENCE, exp: Math.floor(now / 1000) + 300, ...extra });
  const verdict = async (extra) => Boolean((await verifyWorldToken(await sign(claims(extra)), { keys, now })).claims);
  assert.equal(await verdict({ repository: "Supa-Media/tex", ref: "refs/pull/12/merge" }), true);
  assert.equal(await verdict({ repository: "Supa-Media/tex", ref: "refs/heads/main" }), true);
  assert.equal(await verdict({ repository: "Supa-Media/context", ref: "refs/heads/main" }), true);
  assert.equal(await verdict({ repository: "Supa-Media/context", ref: "refs/heads/feature" }), false);
  assert.equal(await verdict({ repository: "someone/tex", ref: "refs/heads/main" }), false);
  assert.equal(await verdict({ repository: "Supa-Media/tex", ref: "refs/heads/main", aud: "context-bench" }), false);
  assert.equal(await verdict({ repository: "Supa-Media/tex", ref: "refs/heads/main", exp: Math.floor(now / 1000) - 1 }), false);
  assert.equal(await verdict({ repository: "Supa-Media/tex", ref: "refs/heads/main", iss: "https://evil.example" }), false);
  // Another key's signature over the same claims.
  const other = await signer();
  assert.equal(Boolean((await verifyWorldToken(await other.sign(claims({ repository: "Supa-Media/tex" })), { keys, now })).claims), false);
});
