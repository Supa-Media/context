// The Mail page's notes through the gateway's front door, from the workspace object (`live/mailNotesRoute.js`,
// `workspaceStore/mailIndex.js`).
//
// 2026-11-25 (owner, approving the boards): "a mail icon underneath the map that opens up in a full page view - and
// it can show special views for mail to bots, mail to areas, and other regular notes". These cases send the request
// the app sends and check the answer is every note with mail the reader may see, newest first, never naming a note
// the reader may not see, and that a note's change is read again.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `canSee` dropped from `handleMailNotes` and `sees` from the index → "a member is never told of a private note's
//     mail" fails.
//  2. The etag check dropped from the index (a summary kept forever) → "a new message is read again" fails.
import { test } from "node:test";
import assert from "node:assert/strict";

import worker from "../src/index.js";
import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { personRows } from "../src/workspaceStore/personRows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { bindingRows } from "../src/workspaceStore/bindingRows.js";
import { workspaceMarks } from "../src/workspaceStore/marks.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { ACCESS_HOMES, objectToken } from "../src/workspaceStore/access.js";
import { sha256Hex } from "../src/controlPlane/index.js";
import { sealBinding } from "../src/workspaceStore/bindingSeal.js";
import { splitWorkspacePath } from "../src/workspacePath.js";
import { METRICS_PATH, MAX_METRICS, METRICS_VERSION, TOGETHER_FLAG } from "../src/live/metricsRoute.js";
import { BYTES_AT_ONCE, BYTES_TOGETHER, CALLS_AT_ONCE, roomFor, sheetsTogether } from "../src/live/metricSheets.js";
import { forgetSheets, sheetsKept } from "../src/data/sheetCache.js";
import { readingOf } from "../src/live/metricsRoute.js";
import { workMetric } from "../src/orient/areaMetrics.js";
import { loadPrivacyState } from "../src/privacy/state.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PRE_PARSED_RULES, PrivacyOverrides } from "../src/privacy/engine.js";
import { createWorkerCtx } from "./workerCtx.mjs";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const all = statement.all(...binds);
        return { toArray: () => all };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

/** Workspace objects by name, each answering as the real object's `serveWorkspaceStore` does, writes included. */
function namespace() {
  const objects = new Map();
  const ops = [];
  // `wait`: how long the object takes over each call; `most`: the most calls, and the most reads, on their way at once; `says`: the
  // size every head answers, if set; `asked`: each call's fields.
  const busy = { wait: 0, now: 0, most: 0, reads: 0, mostReads: 0, says: null };
  const asked = [];
  return {
    ops,
    busy,
    asked,
    idFromName: (name) => ({ name, toString: () => name }),
    get(id) {
      if (!objects.has(id.name)) {
        const sql = durableSql();
        const bodies = texObjects(sql);
        const store = {
          sql,
          objects: bodies,
          facts: workspaceFacts(sql, bodies),
          rows: workspaceRows(sql),
          person: personRows(sql),
          members: workspaceMembers(sql),
          binding: bindingRows(sql),
          marks: workspaceMarks(sql),
          mirror: mirrorOutbox(sql),
          transact: (fn) => fn(),
          flushMirror: async () => ({ done: true }),
          mirrorSoon: async () => {},
        };
        objects.set(id.name, {
          store,
          fetch: async (request) => {
            const said = (response) => {
              if (op !== "head" || busy.says === null) return response;
              const meta = JSON.parse(decodeURIComponent(response.headers.get("x-tex-meta")));
              return new Response(null, { headers: { "x-tex-meta": encodeURIComponent(JSON.stringify(meta === null ? null : { ...meta, size: busy.says })) } });
            };
            const { op } = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}"));
            ops.push(op);
            asked.push(`${op} ${decodeURIComponent(request.headers.get("x-tex-call") ?? "")} ${op.startsWith("ws.") ? await request.clone().text() : ""}`);
            if (busy.wait === 0) return await serveWorkspaceStore(store, request);
            busy.now += 1;
            busy.most = Math.max(busy.most, busy.now);
            if (op === "get") busy.reads += 1;
            busy.mostReads = Math.max(busy.mostReads, busy.reads);
            try {
              await new Promise((resolve) => setTimeout(resolve, busy.wait));
              return said(await serveWorkspaceStore(store, request));
            } finally {
              busy.now -= 1;
              if (op === "get") busy.reads -= 1;
            }
          },
        });
      }
      return objects.get(id.name);
    },
  };
}

const SECRET = "gateway-secret-for-tests-only-0123456789";
const RULES = {
  etag: "m.1",
  accessVersion: 1,
  folders: [{ prefix: "data", visibility: "team" }, { prefix: "data/stripe", visibility: "private" }],
  notes: [{ path: "data/metrics/secret.md", visibility: "private" }],
};

function answerFor(workspaceId, notesHome) {
  return {
    binding: { workspaceId, provider: "r2", endpoint: "https://s3.example-folders.test", bucket: `bucket-${workspaceId}`, accessKeyId: `key-${workspaceId}`, secretAccessKey: `secret-${workspaceId}`, capabilities: { conditionalWrite: true, conditionalCreate: true }, notesHome, notesBackfilledAt: 1, status: "active" },
    searchIndex: null,
    meaningIndex: null,
    encryptionKey: null,
    rotation: null,
    noteCap: null,
    managedEncryption: null,
    privacy: RULES,
    idLayout: "keys",
    features: {},
    keyed: true,
  };
}

const id = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;

/** One person's own workspace on its object: their session, access, sealed binding and notes, all there. */
async function workspace(ns, env, { pwid, user, slug, notes, notesHome = "object" }) {
  const token = objectToken("access", pwid, "a".repeat(43));
  const teamToken = objectToken("access", pwid, "b".repeat(43));
  const access = workspaceClient(env, pwid).access;
  await access.pin(user);
  await access.reach.put([{ workspaceId: pwid, slug, kind: "personal", role: "owner", groups: [], at: 1 }]);
  await access.connections.put([
    { grantId: `g-${pwid}`, clientId: "context-console", clientName: "Context", workspaceId: pwid, scopes: ["context:read", "context:write", "context:private"], tokenHash: await sha256Hex(token), refreshHash: await sha256Hex(`${token}r`), expiresAt: Date.now() + 3_600_000, status: "active", at: 1 },
    { grantId: `t-${pwid}`, clientId: "team-app", clientName: "Team app", workspaceId: pwid, scopes: ["context:read"], tokenHash: await sha256Hex(teamToken), refreshHash: await sha256Hex(`${teamToken}r`), expiresAt: Date.now() + 3_600_000, status: "active", at: 1 },
  ]);
  await access.setHome(ACCESS_HOMES.OBJECT);
  const client = workspaceClient(env, pwid);
  await client.setHome("object");
  await client.setEncryption("none");
  await client.rules.put(RULES, "member");
  const object = ns.get(ns.idFromName(`workspace:${pwid}`));
  object.store.rows.pinWorkspace(pwid);
  const dirs = new Set(); for (const p of Object.keys(notes)) { const parts = p.split("/"); for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/")); }
  const rows = [...dirs].map((path) => ({ id: `d-${path}-${pwid}`, path, kind: "folder", at: 1 }));
  let n = 0;
  for (const [path, text] of Object.entries(notes)) {
    n += 1;
    const noteId = id(n + (slug === "alice" ? 0 : 100));
    rows.push({ id: `f-${pwid}-${n}`, path, kind: "file", at: n + 1, storageKey: `notes/${noteId}.md`, noteId, etag: `e-${pwid}-${n}` });
    await object.store.objects.put(`notes/${noteId}.md`, text);
  }
  for (let at = 0; at < rows.length; at += 2000) object.store.rows.put(rows.slice(at, at + 2000));
  object.store.rows.putRules(RULES);
  object.store.members.put("members", [{ userId: user, personalWorkspaceId: pwid, role: "owner", groups: [], at: 1 }]);
  object.store.members.setHome("object");
  object.store.rows.markBackfilled(1);
  object.store.binding.put({ sealed: await sealBinding(answerFor(pwid, notesHome), { secret: SECRET, workspaceId: pwid }), at: Date.now(), epoch: object.store.binding.get().epoch });
  return { token, teamToken, object, pwid, user, slug };
}


const DAY = (n) => `2026-11-${String(n).padStart(2, "0")}`;
const NOTES = {
  "data/github/about.md": "---\nsource: github\n---\n# GitHub\n",
  "data/github/pull-requests.csv": `id,state,merged:date\n${[1, 2, 3, 4, 5].map((n) => `${n},merged,${DAY(20 + n)}`).join("\n")}\n`,
  "data/stripe/about.md": "---\nsource: stripe\n---\n# Stripe\n",
  "data/stripe/revenue.csv": "id,amount:number,paid:date\n1,512,2026-11-25\n2,100,2026-11-26\n",
  "data/metrics/merged.md": "---\nmetric: Merged\nformula: count(github/pull-requests.id where state = merged)\nevery: month\n---\n# Merged\n",
  "data/metrics/revenue.md": "---\nmetric: Revenue\nformula: sum(stripe/revenue.amount)\nevery: month\nformat: $0.00\n---\n# Revenue\n",
  "data/metrics/per-pr.md": "---\nmetric: Revenue per PR\nformula: sum(stripe/revenue.amount) / count(github/pull-requests.id)\nevery: month\n---\n# Revenue per PR\n",
  "data/metrics/secret.md": "---\nmetric: Secret\nformula: count(github/pull-requests.id)\n---\n# Secret\n",
  "data/metrics/broken.md": "---\nmetric: Broken\nformula: count(\n---\n# Broken\n",
  "areas/plain.md": "# Not a metric\n",
};

async function world({ flags = [TOGETHER_FLAG], notes = NOTES } = {}) {
  forgetSheets();
  const ns = namespace();
  const env = { WORKSPACE_STORE: ns, GATEWAY_SECRET: SECRET, CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "x".repeat(40) };
  const alice = await workspace(ns, env, { pwid: "pAlice", user: "uAlice", slug: "alice", notes });
  await workspaceClient(env, "pAlice").access.flags.put({ flags, at: 1 });
  return { ns, env, alice };
}

const ask = async (w, token, body, prefix = "/@alice") => {
  const response = await worker.fetch(
    new Request(`https://gateway.test${prefix}${METRICS_PATH}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }),
    w.env,
    createWorkerCtx(),
  );
  const text = await response.text();
  return { status: response.status, body: JSON.parse(text), bytes: text.length };
};
const metrics = (...names) => ({ version: METRICS_VERSION, metrics: names.map((name) => `data/metrics/${name}.md`) });
const byPath = (body) => new Map(body.readings.map((each) => [each.path.slice("data/metrics/".length, -3), each]));

test("the route's address is never read as a workspace name", () => {
  assert.deepEqual(splitWorkspacePath(METRICS_PATH), { slug: null, path: METRICS_PATH });
});

test("each metric named is worked out from its sheets, in the order asked, with its periods and newest row", { skip }, async () => {
  const w = await world();
  const { status, body, bytes } = await ask(w, w.alice.token, metrics("revenue", "merged"));
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.kind, "metricReadings");
  assert.equal(body.version, METRICS_VERSION);
  assert.equal(body.complete, true);
  assert.deepEqual(body.readings.map((each) => each.path), ["data/metrics/revenue.md", "data/metrics/merged.md"]);
  const merged = byPath(body).get("merged");
  assert.equal(merged.found, true);
  assert.equal(merged.periods.length, 7);
  assert.equal(merged.periods.at(-1).from.slice(0, 7), merged.latest.status === "ok" ? merged.periods.at(-1).from.slice(0, 7) : "");
  assert.equal(merged.newest, Date.parse("2026-11-25"));
  assert.ok(bytes < 8 * 1024, `${bytes} bytes`);
});

// Architect, 2026-12-01: "test this with a caller who can see one sheet but not another".
test("a caller who sees one sheet but not another: the other's metrics are hidden with nothing more", { skip }, async () => {
  const w = await world();
  const owner = byPath((await ask(w, w.alice.token, metrics("revenue", "per-pr", "merged"))).body);
  assert.notEqual(owner.get("revenue").latest.status, "hidden");
  const { status, body } = await ask(w, w.alice.teamToken, metrics("revenue", "per-pr", "merged", "secret"));
  assert.equal(status, 200, JSON.stringify(body));
  const team = byPath(body);
  // The GitHub sheet is the team's: its metric reads as for the owner.
  assert.deepEqual(team.get("merged").latest, owner.get("merged").latest);
  // The Stripe sheet is held back: a metric reading it alone, or with another, says "hidden" and nothing else.
  for (const name of ["revenue", "per-pr"]) {
    assert.deepEqual(team.get(name), { path: `data/metrics/${name}.md`, found: true, latest: { value: null, status: "hidden" }, now: false, periods: [], newest: null });
  }
  assert.ok(!JSON.stringify(body).toLowerCase().includes("stripe"), JSON.stringify(body));
  // A metric note the caller may not see is not found, as a missing one is.
  assert.deepEqual(team.get("secret"), { path: "data/metrics/secret.md", found: false });
});

test("a note that is missing or not a metric note is not found; a formula that cannot be read is an error", { skip }, async () => {
  const w = await world();
  const { body } = await ask(w, w.alice.token, { version: METRICS_VERSION, metrics: ["data/metrics/nope.md", "areas/plain.md", "data/metrics/broken.md"] });
  assert.deepEqual(body.readings[0], { path: "data/metrics/nope.md", found: false });
  assert.deepEqual(body.readings[1], { path: "areas/plain.md", found: false });
  assert.equal(body.readings[2].latest.status, "error");
});

test("an ask is capped, versioned and strict", { skip }, async () => {
  const w = await world();
  const many = Array.from({ length: MAX_METRICS + 1 }, (_, n) => `data/metrics/m${n}.md`);
  assert.equal((await ask(w, w.alice.token, { version: METRICS_VERSION, metrics: many })).status, 400);
  assert.equal((await ask(w, w.alice.token, { version: 2, metrics: [] })).status, 400);
  assert.equal((await ask(w, w.alice.token, { metrics: [] })).status, 400);
  assert.equal((await ask(w, w.alice.token, { version: METRICS_VERSION, metrics: [], extra: 1 })).status, 400);
});

test("a sheet is parsed once while its etag stands, and read again when it changes", { skip }, async () => {
  const w = await world();
  await ask(w, w.alice.token, metrics("merged"));
  assert.equal(sheetsKept(), 1);
  const before = byPath((await ask(w, w.alice.token, metrics("merged"))).body).get("merged").newest;
  assert.equal(before, Date.parse("2026-11-25"));
  // A new row: a new etag, so the next ask reads the sheet again rather than serve the kept one.
  const key = `notes/${id(2)}.md`;
  await w.alice.object.store.objects.put(key, `${NOTES["data/github/pull-requests.csv"]}6,merged,2026-11-28\n`);
  const after = byPath((await ask(w, w.alice.token, metrics("merged"))).body).get("merged").newest;
  assert.equal(after, Date.parse("2026-11-28"));
});

// Dev, 2026-12-24: every metric on the Areas chart showed "…". Thirty-three metrics took the gateway 179 calls to the
// workspace object, one after another, past the 8 seconds the app waits.
// SABOTAGE: drop `held` from `askCache` → a sheet is looked up once per metric; drop `links` from the `workMetric` call →
// the about notes are; read `kept` for every metric in `areaMetrics.js` → a sheet beside each note is looked for.
test("metrics that share a sheet read it, and its source's about note, once between them", { skip }, async () => {
  const w = await world();
  const names = ["merged", "secret", "per-pr", "revenue"];
  await ask(w, w.alice.token, metrics(...names));
  w.ns.ops.length = 0;
  const { body } = await ask(w, w.alice.token, metrics(...names));
  assert.deepEqual(body.readings.map((each) => each.path), names.map((name) => `data/metrics/${name}.md`), "in the order asked");
  assert.ok(body.readings.every((each) => each.found), JSON.stringify(body));
  const count = (op) => w.ns.ops.filter((each) => each === op).length;
  assert.equal(count("head"), 2, `two sheets, one look each: ${w.ns.ops.join(" ")}`);
  assert.equal(count("ws.facts"), 2, "the metric notes in one read, the sources' about notes in another");
});

// SABOTAGE: drop `ctx.waitUntil` in `handleMetrics`, or key the shared sheets without their columns → these fail.
test("an ask is finished behind an app that gave up on it", { skip }, async () => {
  const w = await world();
  const waits = [];
  const request = new Request(`https://gateway.test/@alice${METRICS_PATH}`, { method: "POST", headers: { authorization: `Bearer ${w.alice.token}`, "content-type": "application/json" }, body: JSON.stringify(metrics("merged")) });
  await worker.fetch(request, w.env, { ...createWorkerCtx(), waitUntil: (promise) => waits.push(promise) });
  const settled = await Promise.all(waits);
  assert.ok(settled.some((each) => each instanceof Response), "the answer itself is waited for");
});

test("a sheet kept for one ask's columns is never read as another's", { skip }, async () => {
  const w = await world();
  await ask(w, w.alice.token, metrics("secret")); // Reads only the pull requests' id.
  const merged = byPath((await ask(w, w.alice.token, metrics("merged"))).body).get("merged"); // Needs their state too.
  assert.ok(merged.periods.some((period) => period.status === "ok" && period.value === 5), JSON.stringify(merged));
});

// The route above runs on an object that also holds back what the reader may not see, so this checks the engine's own
// gate alone: a store that hands over every sheet, and rules that hold one back.
// SABOTAGE: drop the `canSee` line in `orient/areaMetrics.js` `sheetAt` → this fails.
test("the engine judges every sheet with canSee itself, whatever the store would hand over", async () => {
  const texts = { "data/github/pull-requests.csv": NOTES["data/github/pull-requests.csv"], "data/stripe/revenue.csv": NOTES["data/stripe/revenue.csv"] };
  const open = { get: async (key) => (texts[key] === undefined ? null : { etag: `e-${key}`, text: async () => texts[key] }), head: async (key) => (texts[key] === undefined ? null : { etag: `e-${key}` }) };
  const state = await loadPrivacyState(withPrivacyAuthority(open, { rules: { etag: "v1", accessVersion: 1, folders: [{ prefix: "data", visibility: "team" }, { prefix: "data/stripe", visibility: "private" }], notes: [] } }));
  const note = (formula) => ({ path: "data/metrics/x.md", properties: { formula, every: "month" } });
  const at = Date.parse("2026-11-30T12:00:00Z");
  const seen = await workMetric(open, "team", state.rules, state.overrides, note("count(github/pull-requests.id)"), "data", { at });
  assert.equal(readingOf("data/metrics/x.md", seen).latest.status, "ok");
  const held = await workMetric(open, "team", state.rules, state.overrides, note("sum(stripe/revenue.amount)"), "data", { at });
  assert.deepEqual(readingOf("data/metrics/x.md", held), { path: "data/metrics/x.md", found: true, latest: { value: null, status: "hidden" }, now: false, periods: [], newest: null });
  const owner = await workMetric(open, "private", state.rules, state.overrides, note("sum(stripe/revenue.amount)"), "data", { at });
  assert.equal(readingOf("data/metrics/x.md", owner).latest.value, 612);
});

// Production, 2026-12-24 (SUPA-320): forty metrics took 7 to 39 seconds, as busy as the workspace object was, because
// each sheet was four trips to it and the sheets were read one after another. The app waits 8.
const SHEETS = 20;
const MANY = Object.fromEntries(
  Array.from({ length: SHEETS }, (_, n) => [
    [`data/s${n}/about.md`, `---\nsource: s${n}\n---\n# S\n`],
    [`data/s${n}/rows.csv`, `id,made:date\n${Array.from({ length: n + 1 }, (_, row) => `${row},2026-11-25`).join("\n")}\n`],
    [`data/metrics/m${n}.md`, `---\nmetric: M${n}\nformula: count(s${n}/rows.id)\nevery: month\n---\n# M\n`],
    [`data/metrics/n${n}.md`, `---\nmetric: N${n}\nformula: count(s${n}/rows.id)\n---\n# N\n`],
  ]).flat(),
);
const FORTY = Array.from({ length: SHEETS }, (_, n) => [`m${n}`, `n${n}`]).flat();
/** The readings with a rolling window's own times left out: they follow the clock of each ask. */
const values = (body) => body.readings.map(({ path, latest, now, periods, newest }) => ({ path, latest, now, newest, periods: periods.map(({ value, status }) => ({ value, status })) }));

// SABOTAGE: await each metric in turn → `mostReads` is 1; drop `prime` → a lookup per sheet; drop `once` → twice the reads;
// raise CALLS_AT_ONCE's use in `sheetsTogether` to Infinity → `most` passes the limit.
test("forty metrics read their sheets side by side, each found in one call and read once, within the limit", { skip }, async () => {
  const slow = await world({ flags: [], notes: MANY });
  const before = await ask(slow, slow.alice.token, metrics(...FORTY));
  const w = await world({ notes: MANY });
  w.ns.busy.wait = 15;
  w.ns.ops.length = 0;
  const { status, body } = await ask(w, w.alice.token, metrics(...FORTY));
  assert.equal(status, 200, JSON.stringify(body));
  const count = (op) => w.ns.ops.filter((each) => each === op).length;
  assert.equal(count("ws.rows.lookup"), 1, w.ns.ops.join(" "));
  assert.equal(count("head"), SHEETS);
  assert.equal(count("get"), SHEETS);
  assert.ok(w.ns.busy.most > 4 && w.ns.busy.most <= CALLS_AT_ONCE, `${w.ns.busy.most} at once`);
  assert.ok(w.ns.busy.mostReads > 4, `${w.ns.busy.mostReads} sheets read at once`);
  assert.deepEqual(values(body), values(before.body), "the same answers as one after another");
  assert.ok(body.readings.every((each) => each.latest.status !== "hidden"));
});

// SABOTAGE: read `kept` with `cache` rather than `cache.whole` in `areaMetrics.js` → the kept values are lost.
test("a right-now metric's kept readings are whole, though another metric reads one column of that sheet", { skip }, async () => {
  const hour = new Date(Date.now() - 36 * 3_600_000).toISOString();
  const notes = {
    "data/state/about.md": "---\nsource: state\n---\n# State\n",
    "data/state/open.csv": "id,title\n1,a\n2,b\n",
    "data/metrics/open.md": "---\nmetric: Open\nformula: count(state/open.id)\nevery: day\n---\n# Open\n",
    "data/metrics/open.csv": `hour,value\n${hour},7\n`,
    "data/metrics/hours.md": "---\nmetric: Hours\nformula: count(metrics/open.hour)\n---\n# Hours\n",
  };
  for (const flags of [[], [TOGETHER_FLAG]]) {
    const w = await world({ flags, notes });
    const { body } = await ask(w, w.alice.token, metrics("hours", "open"));
    const open = byPath(body).get("open");
    assert.equal(open.now, true, JSON.stringify(open));
    assert.equal(open.latest.value, 2);
    if (flags.length > 0) assert.ok(open.periods.some((period) => period.value === 7), JSON.stringify(open));
  }
});

// SABOTAGE: drop `.filter(sees)` from `paths` in `sheetsTogether` → the held-back sheet is asked for.
test("a sheet the reader may not read is never asked for, together or not, and never served from a kept copy", { skip }, async () => {
  for (const flags of [[], [TOGETHER_FLAG]]) {
    const w = await world({ flags });
    const owner = byPath((await ask(w, w.alice.token, metrics("revenue", "per-pr"))).body);
    assert.notEqual(owner.get("revenue").latest.status, "hidden");
    assert.ok(sheetsKept() > 0, "the owner's sheets are kept");
    w.ns.asked.length = 0;
    const { body } = await ask(w, w.alice.teamToken, metrics("revenue", "per-pr", "merged"));
    for (const name of ["revenue", "per-pr"]) {
      assert.deepEqual(byPath(body).get(name), { path: `data/metrics/${name}.md`, found: true, latest: { value: null, status: "hidden" }, now: false, periods: [], newest: null });
    }
    assert.equal(byPath(body).get("merged").latest.status !== "hidden", true);
    assert.ok(w.ns.asked.length > 0);
    assert.ok(!w.ns.asked.some((each) => each.includes("data/stripe/revenue.csv") || each.includes(`notes/${id(4)}.md`)), `flags ${flags}`);
  }
});

const shelf = (sizes, { failPrime = false } = {}) => {
  const log = { heads: 0, primed: [] };
  const reads = {
    head: async (path) => {
      log.heads += 1;
      return path in sizes ? { etag: `e-${path}`, size: sizes[path] } : null;
    },
  };
  return { log, ...reads, oneRead: () => ({ ...reads, view: true, prime: async (paths) => { log.primed.push(...paths); if (failPrime) throw new Error("busy"); } }) };
};
const none = { get: () => undefined, set: () => {} };

// Torvalds, reviewing context#1730: this limit could be taken out with every test passing.
// SABOTAGE: pass Infinity for BYTES_AT_ONCE where `sheetsTogether` calls `roomFor` → this fails.
test("an ask reads no more than its bytes at once, by the sizes its sheets' heads give", async () => {
  const large = BYTES_AT_ONCE * 0.6;
  const sizes = Object.fromEntries(Array.from({ length: 4 }, (_, at) => [`data/s/${at}.csv`, large]));
  const naming = new Map(Object.keys(sizes).map((path, at) => [`data/metrics/m${at}.md`, [path]]));
  const { view, cache } = await sheetsTogether(shelf(sizes), none, naming, new Map(), () => true);
  let now = 0;
  let most = 0;
  await Promise.all(Object.keys(sizes).map(async (path) => await cache.room(await cache.headOf(view, path), async () => {
    now += 1;
    most = Math.max(most, now);
    await new Promise((resolve) => setTimeout(resolve, 2));
    now -= 1;
  })));
  assert.equal(most, 1, "two of them together are over the limit");
});

// SABOTAGE: drop `.filter(sees)` from the kept readings' paths given to `prime` → this fails.
test("a kept-readings sheet the reader may not read is not looked up with the rest", async () => {
  const store = shelf({ "data/s/a.csv": 1 });
  const naming = new Map([["data/metrics/open.md", ["data/s/a.csv"]], ["data/metrics/held.md", ["data/s/a.csv"]]]);
  await sheetsTogether(store, none, naming, new Map(), (path) => path !== "data/metrics/held.csv");
  assert.deepEqual(store.log.primed, ["data/s/a.csv", "data/metrics/open.csv"]);
});

// SABOTAGE: drop `if (ready.together)` in `metricsRoute.js` and work every metric out at once → this fails.
test("metrics over more sheets than an ask may hold are read one at a time through the route", { skip }, async () => {
  const w = await world({ notes: MANY });
  // Each sheet's head says a size two of which fit in one read, and all of which are past what an ask may hold.
  const names = Array.from({ length: 12 }, (_, n) => `m${n}`);
  w.ns.busy.says = Math.floor(BYTES_AT_ONCE * 0.48);
  assert.ok(w.ns.busy.says * names.length > BYTES_TOGETHER);
  w.ns.busy.wait = 5;
  const { body } = await ask(w, w.alice.token, metrics(...names));
  assert.deepEqual(body.readings.map((each) => each.latest.status !== "hidden"), names.map(() => true));
  assert.equal(w.ns.busy.mostReads, 1);
});

// SABOTAGE: return `together: true` always → the first fails; let `prime`'s failure through → the last does.
test("an ask of more sheets than it may hold at once is worked out one after another; missing sheets take no room", async () => {
  const big = BYTES_TOGETHER / 8;
  const naming = (n) => new Map(Array.from({ length: n }, (_, at) => [`data/metrics/m${at}.md`, [`data/s/${at}.csv`]]));
  const sizes = Object.fromEntries(Array.from({ length: 9 }, (_, at) => [`data/s/${at}.csv`, big]));
  const plan = async (store, n) => await sheetsTogether(store, none, naming(n), new Map(), () => true);
  assert.equal((await plan(shelf(sizes), 9)).together, false);
  assert.equal((await plan(shelf(sizes), 8)).together, true);
  assert.equal((await plan(shelf({}), 40)).together, true, "none of them there");
  const failing = shelf(sizes, { failPrime: true });
  const { view } = await plan(failing, 2);
  assert.equal(view, failing, "a lookup that failed is not remembered for every sheet");
});

// SABOTAGE: drop the `bytes` half of `fits` → "large reads" fails; drop `next()` → the waiting work never runs.
test("room is kept: so many calls, so many bytes, large reads alone, small ones not held up behind them", async () => {
  const room = roomFor(3, BYTES_AT_ONCE);
  let bytes = 0;
  let running = 0;
  let mostBytes = 0;
  let most = 0;
  const order = [];
  const read = (name, size) => room(size, async () => {
    order.push(name);
    running += 1;
    bytes += size;
    most = Math.max(most, running);
    mostBytes = Math.max(mostBytes, bytes);
    await new Promise((resolve) => setTimeout(resolve, 2));
    running -= 1;
    bytes -= size;
    if (name === "fails") throw new Error("no");
  });
  const large = BYTES_AT_ONCE * 0.7;
  const settled = await Promise.allSettled([read("a", large), read("b", large), read("small", 10), read("fails", 10), read("c", BYTES_AT_ONCE * 2), read("d", 0)]);
  assert.deepEqual(settled.map((each) => each.status), ["fulfilled", "fulfilled", "fulfilled", "rejected", "fulfilled", "fulfilled"]);
  assert.equal(order.length, 6);
  assert.ok(order.indexOf("small") < order.indexOf("b"), order.join(" "));
  assert.ok(most <= 3, `${most} at once`);
  assert.equal(mostBytes, BYTES_AT_ONCE * 2, "only the one larger than the limit passes it, alone");
});
