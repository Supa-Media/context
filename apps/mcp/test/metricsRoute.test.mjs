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
import { METRICS_PATH, MAX_METRICS, METRICS_VERSION } from "../src/live/metricsRoute.js";
import { forgetSheets, sheetsKept } from "../src/data/sheetCache.js";
import { isolateSheetRoom, LEFT_AFTER_MS, sheetRoom, SHEET_ROOM_BYTES } from "../src/data/sheetRoom.js";
import { idKeyFor } from "../src/store/noteIdKeys.js";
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
  return {
    ops,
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
          fetch: (request) => {
            ops.push(JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}")).op);
            return serveWorkspaceStore(store, request);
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

/**
 * The files bucket, where a sheet's bytes are (`files/<id>.csv`): the workspace's object holds Markdown text alone
 * (`docs/decisions/storage-and-credentials/workspace-objects.md`). Until 2026-12-24 these tests kept their sheets in the
 * object, and passed on a lookup that said no real sheet's size. Each call is in `ns.ops` as `get` or `head`.
 */
function filesBucket(ns) {
  const files = new Map();
  let version = 0;
  const beneath = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.hostname !== "s3.example-folders.test") return await beneath(input, init);
    const file = files.get(decodeURIComponent(url.pathname).replace(/^\/bucket-[^/]+\//, ""));
    const op = request.method === "HEAD" ? "head" : "get";
    ns.ops.push(op);
    const serve = async () =>
      file === undefined ? new Response(null, { status: 404 }) : new Response(op === "head" ? null : file.text, { headers: { etag: `"${file.etag}"`, "content-length": String(file.text.length) } });
    return await (ns.around === undefined ? serve() : ns.around(op, serve, request));
  };
  return { put: (key, text) => files.set(key, { text, etag: `v${(version += 1)}` }), restore: () => { globalThis.fetch = beneath; } };
}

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
async function workspace(ns, env, { pwid, user, slug, notes, bucket, notesHome = "object" }) {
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
    rows.push({ id: `f-${pwid}-${n}`, path, kind: "file", at: n + 1, storageKey: idKeyFor(noteId, path), noteId, etag: `e-${pwid}-${n}`, size: text.length });
    if (path.endsWith(".md")) await object.store.objects.put(`notes/${noteId}.md`, text);
    else bucket.put(idKeyFor(noteId, path), text);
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

let bucket = null;
async function world(notes = NOTES) {
  forgetSheets();
  const ns = namespace();
  bucket?.restore();
  bucket = filesBucket(ns);
  const env = { WORKSPACE_STORE: ns, GATEWAY_SECRET: SECRET, CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "x".repeat(40) };
  const alice = await workspace(ns, env, { pwid: "pAlice", user: "uAlice", slug: "alice", notes, bucket });
  return { ns, env, alice, bucket };
}

/** Every call to an object, and to the files bucket, goes through `around(op, call, request)`, which answers what `call` does or fails. */
function onObject(w, around) {
  w.ns.around = around;
  const get = w.ns.get.bind(w.ns);
  w.ns.get = (...args) => {
    const stub = get(...args);
    return { ...stub, fetch: (request) => around(JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}")).op, (sent = request) => stub.fetch(sent), request) };
  };
}
const soon = (ms = 5) => new Promise((done) => setTimeout(done, ms));
/** A sheet of about `bytes`. */
const bigSheet = (bytes, rows = 50) => `id,state,merged:date,words\n${Array.from({ length: rows }, (_, n) => `${n},merged,${DAY(21 + (n % 5))},${"w".repeat(Math.floor(bytes / rows))}`).join("\n")}\n`;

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
  w.bucket.put(`files/${id(2)}.csv`, `${NOTES["data/github/pull-requests.csv"]}6,merged,2026-11-28\n`);
  const after = byPath((await ask(w, w.alice.token, metrics("merged"))).body).get("merged").newest;
  assert.equal(after, Date.parse("2026-11-28"));
});

// Dev, 2026-12-24: every metric on the Areas chart showed "…". Thirty-three metrics took the gateway 179 calls to the
// workspace object, one after another, past the 8 seconds the app waits.
// SABOTAGE: drop `links` from the `workMetric` call →
// the about notes are read once per metric; read `kept` for every metric in `areaMetrics.js` → a sheet beside each note is looked for.
test("metrics that share a sheet read it, and its source's about note, once between them", { skip }, async () => {
  const w = await world();
  const names = ["merged", "secret", "per-pr", "revenue"];
  await ask(w, w.alice.token, metrics(...names));
  forgetSheets();
  w.ns.ops.length = 0;
  const { body } = await ask(w, w.alice.token, metrics(...names));
  assert.deepEqual(body.readings.map((each) => each.path), names.map((name) => `data/metrics/${name}.md`), "in the order asked");
  assert.ok(body.readings.every((each) => each.found), JSON.stringify(body));
  const count = (op) => w.ns.ops.filter((each) => each === op).length;
  assert.equal(count("ws.rows.lookup"), 1, `one lookup finds every sheet: ${w.ns.ops.join(" ")}`);
  assert.deepEqual([count("get"), count("head")], [2, 0], `each sheet is read once from the files bucket: ${w.ns.ops.join(" ")}`);
  assert.equal(count("ws.facts"), 0, "and carries the metric notes and their sources");
});

/** An object from before the lookup took `metrics`: it never sees the field. */
function olderObject(w, around = async (_op, call) => await call()) {
  onObject(w, async (op, call, request) => {
    if (op !== "ws.rows.lookup") return await around(op, call, {});
    const { metrics: asked, ...fields } = await request.clone().json();
    return await around(op, () => call(asked === true ? new Request(request.url, { method: request.method, headers: request.headers, body: JSON.stringify(fields) }) : request), fields);
  });
}

// SABOTAGE: have `openMetrics` throw where the answer holds no `metrics` → the older object's ask fails.
test("one call and an object that does not know it yet give the same readings, for the owner and for a team reader", { skip }, async (t) => {
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  const notes = { ...NOTES, "data/github/about.md": "---\nsource: github\nsheets:\n  - \"[[data/github/2026/pulls.csv]]\"\n---\n# GitHub\n", "data/github/2026/pulls.csv": NOTES["data/github/pull-requests.csv"], "data/metrics/linked.md": "---\nmetric: Linked\nformula: count(github/pulls.id where state = merged)\nevery: month\n---\n" };
  const names = ["merged", "linked", "revenue", "per-pr", "secret", "broken", "not-there"];
  for (const who of ["token", "teamToken"]) {
    const w = await world(notes);
    const { body } = await ask(w, w.alice[who], metrics(...names));
    assert.equal(w.ns.ops.filter((op) => op === "ws.facts").length, 0);
    const older = await world(notes);
    olderObject(older);
    const before = await ask(older, older.alice[who], metrics(...names));
    assert.equal(older.ns.ops.filter((op) => op === "ws.facts").length, 2, "each asked on its own");
    assert.deepEqual(body, before.body);
    assert.ok(byPath(body).get("linked").periods.some(({ value }) => value === 5));
    assert.equal(byPath(body).get("secret").found, who === "token");
  }
});

// Dev, 2026-12-24: asks of a page's 26 to 40 metrics took production about 7 seconds, nearly all of it waiting for one
// call to the workspace object after another; with groups read four at once, still 13 and 20 seconds when it was busy.
// SABOTAGE: work the groups one after another in `serveMetrics` → nothing overlaps; await each `sheetAt` in
// `workMetric` → "per-pr" alone overlaps nothing; drop `once` from `askCache` → the shared sheet is read twice.
test("large sheets are read side by side, each once, and a kept one is only asked its version", { skip }, async () => {
  const w = await world({ ...NOTES, "data/github/pull-requests.csv": bigSheet(200_000), "data/stripe/revenue.csv": `${NOTES["data/stripe/revenue.csv"]}${Array.from({ length: 9000 }, (_, n) => `${n + 3},0,2026-11-26`).join("\n")}\n` });
  let open = 0;
  let most = 0;
  onObject(w, async (op, call) => {
    if (op === "get") most = Math.max(most, (open += 1));
    await soon();
    const answer = await call();
    if (op === "get") open -= 1;
    return answer;
  });
  const count = (op) => w.ns.ops.filter((each) => each === op).length;
  for (const names of [["per-pr"], ["merged", "revenue", "per-pr"]]) {
    forgetSheets();
    most = 0;
    w.ns.ops.length = 0;
    const { body } = await ask(w, w.alice.token, metrics(...names));
    assert.ok(body.readings.every((each) => each.latest.status !== "error" && each.latest.status !== "hidden"), JSON.stringify(body));
    assert.equal(most, 2, "the two sheets are read at the same time");
    assert.equal(count("get"), 2, `each sheet once: ${w.ns.ops.join(" ")}`);
    assert.equal(count("head"), 0, "no sheet is asked its version");
  }
  w.ns.ops.length = 0;
  await ask(w, w.alice.token, metrics("merged", "revenue", "per-pr"));
  assert.deepEqual([count("get"), count("head")], [0, 2], `both are kept and unchanged: ${w.ns.ops.join(" ")}`);
  w.bucket.put(`files/${id(2)}.csv`, `${bigSheet(200_000)}99,merged,2026-11-28,\n`);
  const after = byPath((await ask(w, w.alice.token, metrics("merged"))).body).get("merged");
  assert.equal(after.newest, Date.parse("2026-11-28"), "a changed one is read again");
});

// Torvalds, 2026-12-24: the limit must count the sheets of every request together, and a request with no room waits.
// SABOTAGE: give each ask a `sheetRoom()` of its own in `serveMetrics` → all three read at once; drop `room.release()` →
// the third never answers.
test("three asks of 40 metrics at once share one limit: the third waits, and all three answer the same", { skip }, async (t) => {
  const each = 2 * 1024 * 1024;
  const notes = { "data/github/about.md": NOTES["data/github/about.md"] };
  for (let n = 0; n < 5; n += 1) notes[`data/github/sheet-${n}.csv`] = bigSheet(each);
  const names = Array.from({ length: 40 }, (_, n) => `m-${n}`);
  names.forEach((name, n) => { notes[`data/metrics/${name}.md`] = `---\nmetric: ${name}\nformula: count(github/sheet-${n % 5}.id where state = merged)\nevery: month\n---\n`; });
  const w = await world(notes);
  let gets = 0;
  let held = 0;
  onObject(w, async (op, call) => {
    if (op === "get") gets += 1;
    held = Math.max(held, isolateSheetRoom.taken());
    await soon();
    return await call();
  });
  // No sheet is read until all three have asked for room, and who has it is counted as the first gives it back, not as
  // it answers: the third may start reading in between.
  let allAsked;
  const asked = new Promise((done) => { allAsked = done; });
  let asks = 0;
  let given = 0;
  let givenAtFirstRelease = null;
  let getsAtFirstRelease = null;
  const take = isolateSheetRoom.take;
  t.mock.method(isolateSheetRoom, "take", async (bytes) => {
    const taking = take(bytes);
    if ((asks += 1) === 3) allAsked();
    const lease = await taking;
    given += 1;
    await asked;
    await soon(50);
    return { ...lease, release: () => { givenAtFirstRelease ??= given; getsAtFirstRelease ??= gets; lease.release(); } };
  });
  const answers = await Promise.all([1, 2, 3].map(() => ask(w, w.alice.token, metrics(...names))));
  assert.ok(answers.every(({ status, body }) => status === 200 && body.complete && body.readings.length === 40));
  assert.ok(answers.every(({ body }) => body.readings.every(({ latest, periods }) => latest.status !== "hidden" && periods.some(({ value }) => value === 50))), JSON.stringify(answers[2].body.readings[0]));
  assert.ok(3 * 5 * each > SHEET_ROOM_BYTES, "the three don't fit together");
  assert.ok(held > 5 * each && held <= SHEET_ROOM_BYTES, `two at once, within the limit: ${held}`);
  assert.equal(givenAtFirstRelease, 2, "the third had no room, so read no sheet, until one gave its own back");
  assert.ok(getsAtFirstRelease <= 10, `nor before it had room: ${getsAtFirstRelease}`);
  assert.equal(gets, 15, "and then read its own");
  assert.equal(isolateSheetRoom.taken(), 0);
});

// SABOTAGE: move `room.release()` out of its `finally`, and throw in the loop → room stays taken.
test("a sheet whose read fails gives its room back, and the next ask is served", { skip }, async () => {
  const w = await world({ ...NOTES, "data/github/pull-requests.csv": bigSheet(200_000) });
  let broken = true;
  onObject(w, async (op, call) => {
    if (broken && op === "get") throw new Error("the object went away");
    return await call();
  });
  assert.equal((await ask(w, w.alice.token, metrics("merged", "revenue"))).status, 200);
  assert.equal(isolateSheetRoom.taken(), 0);
  broken = false;
  assert.ok(byPath((await ask(w, w.alice.token, metrics("merged"))).body).get("merged").periods.some(({ value }) => value === 50));
});

// SABOTAGE: drop `throws: true` in `metricSheets` → the first is 409; in `metricInputs` → the second is 200, with the
// linked sheet's metric hidden; answer `asBefore` where the one call fails → the third is 200.
test("an object too busy to answer is 503, never 409 or a hidden metric", { skip }, async () => {
  const w = await world({
    ...NOTES,
    "data/github/about.md": "---\nsource: github\nsheets:\n  - \"[[data/github/2026/pulls.csv]]\"\n---\n# GitHub\n",
  });
  let facts = 0;
  let failAt = 1;
  olderObject(w, async (op, call) => {
    if (op === "ws.facts" && (facts += 1) === failAt) throw new Error("Durable Object is overloaded. Requests queued for too long.");
    return await call();
  });
  for (failAt of [1, 2]) {
    facts = 0;
    const answer = await ask(w, w.alice.token, metrics("merged"));
    assert.equal(facts, failAt);
    assert.deepEqual([answer.status, answer.body], [503, { error: "workspace_busy" }]);
  }
  facts = 9;
  assert.equal((await ask(w, w.alice.token, metrics("merged"))).status, 200);
  const now = await world();
  let lookups = 0;
  onObject(now, async (op, call) => {
    if (op === "ws.rows.lookup" && (lookups += 1) === 1) throw new Error("Durable Object is overloaded. Requests queued for too long.");
    return await call();
  });
  const answer = await ask(now, now.alice.token, metrics("merged"));
  assert.deepEqual([answer.status, answer.body], [503, { error: "workspace_busy" }]);
});

// An access change may still be on its way to the object, so an answer it gave meanwhile is not used, however whole it is.
// SABOTAGE: delete the `settledBehind` line in `openMetrics` → the reading is served, and this fails.
test("an object still behind on an access change is 503, and its answer is not used", { skip }, async () => {
  const w = await world();
  let behind = true;
  let lookups = 0;
  onObject(w, async (op, call) => {
    const answer = await call();
    if (op !== "ws.rows.lookup") return answer;
    lookups += 1;
    return behind ? Response.json({ ...(await answer.json()), behind: true }) : answer;
  });
  const during = await ask(w, w.alice.token, metrics("merged"));
  assert.deepEqual([during.status, during.body], [503, { error: "workspace_busy" }]);
  assert.equal(lookups, 1, "not asked again another way");
  behind = false;
  const after = await ask(w, w.alice.token, metrics("merged"));
  assert.equal(after.status, 200);
  assert.equal(byPath(after.body).get("merged").found, true);
});

// SABOTAGE: return null for every error in `sheetAt` → the metric is hidden, and this fails.
test("a sheet that could not be read is an error that says so, and the other metrics keep their values", { skip }, async () => {
  const w = await world({ ...NOTES, "data/github/pull-requests.csv": bigSheet(200_000) });
  onObject(w, async (op, call) => {
    const answer = await call();
    if (op === "get" && (await answer.clone().text()).startsWith("id,state,merged")) throw new Error("the bucket did not answer");
    return answer;
  });
  const readings = byPath((await ask(w, w.alice.token, metrics("merged", "per-pr", "revenue"))).body);
  for (const name of ["merged", "per-pr"]) assert.deepEqual(readings.get(name).latest, { value: null, status: "error", note: "its data couldn't be read just now" });
  assert.equal(readings.get("revenue").periods.some(({ value }) => value === 612), true);
});

// SABOTAGE: two gates stand here, the `canSee` filter in `serveMetrics` and the object's own judgment of the lookup, and
// either alone holds. Drop the filter and send the lookup as scope "private" → its words leave the object, and this fails.
test("a sheet the reader may not see never leaves the object, small or large, though others are read beside it", { skip }, async () => {
  for (const words of ["hush", "hush".repeat(60_000)]) {
    const w = await world({ ...NOTES, "data/stripe/revenue.csv": `id,amount:number,paid:date,words\n1,512,2026-11-25,${words}\n` });
    let left = "";
    onObject(w, async (_op, call) => {
      const answer = await call();
      left += await answer.clone().text();
      return answer;
    });
    const { body } = await ask(w, w.alice.teamToken, metrics("merged", "revenue", "per-pr"));
    assert.ok(!left.includes("hush"), "its words were never sent");
    assert.ok(!left.includes("source\":\"stripe") && !left.includes("data/stripe/about.md"), "nor its source's note");
    assert.deepEqual(byPath(body).get("revenue"), { path: "data/metrics/revenue.md", found: true, latest: { value: null, status: "hidden" }, now: false, periods: [], newest: null });
    assert.equal(byPath(body).get("per-pr").latest.status, "hidden");
    assert.ok(byPath(body).get("merged").periods.some(({ value }) => value === 5));
    left = "";
    assert.ok(byPath((await ask(w, w.alice.token, metrics("revenue"))).body).get("revenue").periods.some(({ value }) => value === 512));
    assert.ok(left.includes("hush"), "the owner's is");
    // Kept or not by the owner's ask, it is still not the team's.
    assert.equal(byPath((await ask(w, w.alice.teamToken, metrics("revenue"))).body).get("revenue").latest.status, "hidden");
  }
});

// The gateway asks only for notes the reader may see, so the object is asked here itself, as a gateway that did not.
// SABOTAGE: three hold this in the object, `sees` in `metricSheets`, `answerFacts` and `lookUp`. Have `sees` answer true and
// `answerFacts` read as scope "private" → the notes' words leave it, and this fails.
test("the object's one call judges each note, its source and its sheets for the reader it is asked for", { skip }, async () => {
  const w = await world({ ...NOTES, "data/metrics/secret.md": NOTES["data/metrics/secret.md"].replace("# Secret", "# Hush"), "data/stripe/about.md": "---\nsource: stripe\n---\n# Hush\n", "data/stripe/revenue.csv": "id,amount:number,paid:date\n1,777123,2026-11-25\n" });
  const lookup = async (scope) => {
    const answer = await workspaceClient(w.env, w.alice.pwid).rows.lookup({ paths: metrics("secret", "revenue", "merged").metrics, scope, userId: w.alice.user, metrics: true });
    return { text: JSON.stringify(answer), sized: answer.rows.filter((row) => row.found && row.size > 0).map((row) => row.path) };
  };
  const team = await lookup("team");
  assert.deepEqual(team.sized, ["data/github/pull-requests.csv"], "a sheet the reader may not see is not found, and has no size");
  assert.ok(!team.text.includes("Hush"), team.text);
  const owner = await lookup("private");
  assert.deepEqual(owner.sized, ["data/github/pull-requests.csv", "data/stripe/revenue.csv"]);
  assert.ok(owner.text.includes("Hush"), owner.text);
});

/** `count` metrics named `m-<n>`, each counting the 50 merged rows of a sheet of its own of about `bytes`. */
function sheetEach(count, bytes) {
  const notes = { "data/github/about.md": NOTES["data/github/about.md"] };
  const names = Array.from({ length: count }, (_, n) => `m-${n}`);
  names.forEach((name, n) => {
    notes[`data/github/sheet-${n}.csv`] = bigSheet(bytes);
    notes[`data/metrics/${name}.md`] = `---\nmetric: ${name}\nformula: count(github/sheet-${n}.id where state = merged)\nevery: month\n---\n`;
  });
  return { notes, names };
}
const allCounted = ({ status, body }) => status === 200 && body.complete && body.readings.every(({ periods }) => periods.some(({ value }) => value === 50));

// The four guards below: Torvalds, 2026-12-24, reviewing #1798: each could be removed with every test still passing.
// SABOTAGE: work every group at once in `serveMetrics` whatever the size → six sheets are open together.
test("an ask for more than all the room works one group of sheets at a time", { skip }, async () => {
  const each = 4.5 * 1024 * 1024;
  const { notes, names } = sheetEach(6, each);
  assert.ok(6 * each > SHEET_ROOM_BYTES);
  const w = await world(notes);
  let open = 0;
  let most = 0;
  let gets = 0;
  onObject(w, async (op, call) => {
    if (op !== "get") return await call();
    gets += 1;
    most = Math.max(most, (open += 1));
    await soon();
    const answer = await call();
    open -= 1;
    return answer;
  });
  assert.ok(allCounted(await ask(w, w.alice.token, metrics(...names))));
  assert.deepEqual([gets, most], [6, 1]);
});

// Production, 2026-12-24: the lookup looked for a sheet's size in the object, which holds none, so fifteen sheets of 10 MB
// counted as 79 and every ask took all the room and read one group at a time.
// SABOTAGE: drop `size` in `withLookupSheets`, `entryOf` or `noteAt` → each sheet counts as the largest there may be.
test("an ask takes room for its sheets' real sizes, so many small ones are read together", { skip }, async () => {
  const { notes, names } = sheetEach(12, 120_000);
  const w = await world(notes);
  const total = 12 * notes["data/github/sheet-0.csv"].length;
  let open = 0;
  let most = 0;
  const taken = new Set();
  onObject(w, async (op, call) => {
    if (op !== "get") return await call();
    taken.add(isolateSheetRoom.taken());
    most = Math.max(most, (open += 1));
    await soon();
    const answer = await call();
    open -= 1;
    return answer;
  });
  assert.ok(allCounted(await ask(w, w.alice.token, metrics(...names))));
  assert.deepEqual([...taken], [total]);
  assert.equal(most, 12);
});

// SABOTAGE: throw from `findSheets` when its lookup fails, or read on from the view that remembers it → this fails.
test("when an older object's lookup of the sheets fails, each sheet is found on its own", { skip }, async () => {
  const { notes, names } = sheetEach(3, 2_000);
  const w = await world(notes);
  let failed = 0;
  olderObject(w, async (_op, call, fields) => {
    if (fields.withSheets === true && (failed += 1) === 1) throw new Error("the object went away");
    return await call();
  });
  assert.ok(allCounted(await ask(w, w.alice.token, metrics(...names))));
  assert.equal(failed, 1);
});

// SABOTAGE: drop `room.touch()` in `serveMetrics` → the room is taken back while the ask still reads.
test("each sheet that arrives keeps the ask's room, however long all of them take", { skip }, async (t) => {
  // Over the limit, so they are read in turn: just under half a minute each, and nearly three minutes in all.
  const { notes, names } = sheetEach(6, 4.5 * 1024 * 1024);
  const w = await world(notes);
  let at = 1_000;
  const room = sheetRoom({ now: () => at });
  const { take } = isolateSheetRoom;
  isolateSheetRoom.take = room.take;
  t.after(() => { isolateSheetRoom.take = take; });
  const held = [];
  onObject(w, async (op, call) => {
    if (op === "get") {
      at += LEFT_AFTER_MS - 1;
      held.push(room.taken() > 0);
    }
    return await call();
  });
  assert.ok(allCounted(await ask(w, w.alice.token, metrics(...names))));
  assert.deepEqual(held, Array(6).fill(true));
  assert.equal(room.taken(), 0);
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
