// Tokens bounded to one piece of work, kept in the person object (src/workspaceStore/personBound.js,
// docs/decisions/identity-and-access/access-in-objects.md "A bounded token"): a seat run reaches one shared workspace
// below owner, a computer run acts as the person's texts, a bot's helper as its bot; and each ends with what it stands on.
//
// Sabotage, each confirmed to fail: an owner's seat run read as owner; the run's session kept the texts' client; the
// helper read its parent whatever its status; `keep` written over an ended token; `endTexts` left out of `revokeAll`.
import { test } from "node:test";
import assert from "node:assert/strict";

import { ACCESS_HOMES, AccessRowRefused } from "../src/workspaceStore/access.js";
import { BOUND_PREFIX } from "../src/workspaceStore/personBound.js";
import { personAccessClient } from "../src/workspaceStore/personClient.js";
import { personRows, sessionFor } from "../src/workspaceStore/personRows.js";
import { servePersonCall } from "../src/workspaceStore/personServe.js";
import { normalizeSession } from "../src/sessionPayload.js";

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

const hex = (seed) => seed.repeat(64).slice(0, 64);
const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const PHONE = hex("a1");
const TOKEN = hex("0f");
const FULL = ["context:read", "context:write", "context:private"];

const SEAT = { workspaceId: "ws_supa", path: "areas/eng/mail.md", mailboxId: "mb_abcdefgh", asks: [{ at: "2026-12-24T10:00:00.000Z", from: "nora", writer: "user_nora" }], person: ["dev"] };
const HELPER = { helperId: "hlp_0123456789abcdef", workspaceId: "ws_supa", bot: "grok-bot", botName: "Grok Bot", name: "Claude", mail: "claude-via-grok-bot", note: "bots/grok-bot/helpers/fix.md" };
const seat = (over = {}) => ({ kind: "seat", tokenHash: TOKEN, grantId: "g_texts", at: NOW, expiresAt: NOW + 15 * MINUTE, seat: SEAT, ...over });
const run = (over = {}) => ({ kind: "run", tokenHash: TOKEN, grantId: "g_texts", at: NOW, expiresAt: NOW + 20 * MINUTE, ...over });
const helper = (over = {}) => ({ kind: "helper", tokenHash: TOKEN, grantId: "g_bot", at: NOW, expiresAt: NOW + 8 * 60 * MINUTE, helper: HELPER, ...over });

const REACH = [
  { workspaceId: "ws_dev", slug: "dev", kind: "personal", role: "owner", groups: [], at: 1 },
  { workspaceId: "ws_supa", slug: "supa", kind: "shared", role: "owner", groups: ["leads"], at: 1 },
  { workspaceId: "ws_other", slug: "other", kind: "shared", role: "editor", groups: [], at: 1 },
];
const texting = (over = {}) => ({ phoneHashes: [PHONE], paused: false, scopes: FULL, timeZone: null, settings: null, identity: { name: "Dev" }, at: 10, ...over });
const bot = (over = {}) => ({ grantId: "g_bot", clientId: "grok-client", clientName: "Cursor", workspaceId: "ws_supa", scopes: ["context:read", "context:write"], tokenHash: hex("1a"), refreshHash: hex("2b"), expiresAt: NOW + 60 * MINUTE, status: "active", machine: true, at: 5, ...over });

function person() {
  const store = personRows(durableSql());
  store.pin("user_dev");
  store.put("reach", REACH);
  store.setHome(ACCESS_HOMES.OBJECT);
  store.texting.put(texting());
  store.put("connections", [bot()]);
  return store;
}
/** The session as the gateway serves it: a payload `normalizeSession` refuses fails here. */
const served = (store, now = NOW, token = TOKEN) => {
  const session = sessionFor(store, token, now);
  return session === null ? null : normalizeSession(session);
};

test("a seat run reaches the one shared workspace, never as its owner, never privately, with no names", { skip }, () => {
  const store = person();
  assert.deepEqual(store.bound.keep(seat(), NOW), { kept: true });
  const session = served(store);
  assert.deepEqual(session.workspaces, [{ workspaceId: "ws_supa", slug: "supa", role: "editor", kind: "shared", grantedNames: [] }]);
  assert.deepEqual(session.scopes, ["context:read", "context:write"]);
  assert.equal(session.clientId, "context_texts");
  assert.equal(session.defaultWorkspaceId, "ws_supa");
  assert.deepEqual(JSON.parse(JSON.stringify(session.seatRun)), SEAT);
  assert.equal(session.texterIdentity, undefined);
  assert.equal(served(store, NOW + 15 * MINUTE), null, "its own time ends it");
});

test("a seat run ends when its person leaves the workspace, and never opens a personal one", { skip }, () => {
  const store = person();
  store.bound.keep(seat(), NOW);
  store.bound.keep(seat({ tokenHash: hex("3c"), seat: { ...SEAT, workspaceId: "ws_dev" } }), NOW);
  assert.equal(served(store, NOW, hex("3c")), null);
  store.remove("reach", ["workspace:ws_supa"], 50);
  assert.equal(served(store), null);
});

test("a computer run acts as the person's own texts under its own client, and carries nothing that says who is texting", { skip }, () => {
  const store = person();
  store.bound.keep(run(), NOW);
  const session = served(store);
  assert.equal(session.clientId, "context_tex_machine_run");
  assert.equal(session.clientName, "Tex on your computer");
  assert.equal(session.grantId, "g_texts");
  assert.deepEqual(session.scopes, FULL);
  assert.equal(session.defaultWorkspaceId, "ws_dev");
  assert.deepEqual(session.workspaces.map((entry) => [entry.workspaceId, entry.role, entry.grantedNames]), [["ws_dev", "owner", []], ["ws_other", "editor", []], ["ws_supa", "owner", []]]);
  assert.equal(sessionFor(store, TOKEN, NOW).texterIdentity, undefined);
});

test("pausing texting, or unlinking a phone, ends a seat run and a computer run, and starting again brings neither back", { skip }, () => {
  for (const change of [{ paused: true }, { phoneHashes: [] }]) {
    const store = person();
    store.bound.keep(run(), NOW);
    store.bound.keep(seat({ tokenHash: hex("3c") }), NOW);
    store.bound.keep(helper({ tokenHash: hex("4d") }), NOW);
    store.texting.put(texting({ ...change, at: 20 }));
    store.texting.put(texting({ at: 30 }));
    assert.equal(served(store), null);
    assert.equal(served(store, NOW, hex("3c")), null);
    assert.notEqual(served(store, NOW, hex("4d")), null, "a bot's helper never stood on the texts");
  }
});

test("a token made before the person's texts ended and landing after opens nothing; one made since does", { skip }, () => {
  const store = person();
  const now = Date.now();
  store.texting.put(texting({ phoneHashes: [], at: 20 }));
  const early = (over) => ({ at: now - 1000, expiresAt: now + 10 * MINUTE, ...over });
  assert.deepEqual(store.bound.keep(run(early()), now), { kept: false });
  assert.deepEqual(store.bound.keep(seat(early()), now), { kept: false });
  assert.equal(served(store, now), null);
  assert.deepEqual(store.bound.keep(helper(early({ tokenHash: hex("4d") })), now), { kept: true });
  assert.deepEqual(store.bound.keep(run(early({ at: now + 2000 })), now + 2000), { kept: true });
});

test("a bot's helper acts as its bot, shown as its helper, past the bot's own hour", { skip }, () => {
  const store = person();
  store.bound.keep(helper(), NOW);
  const session = served(store, NOW + 2 * 60 * MINUTE);
  assert.equal(session.grantId, "g_bot");
  assert.equal(session.clientId, "grok-client");
  assert.equal(session.clientName, "Claude via Grok Bot");
  assert.equal(session.defaultWorkspaceId, "ws_supa");
  assert.deepEqual(session.scopes, ["context:read", "context:write"]);
  assert.deepEqual({ ...session.helper }, HELPER);
  assert.equal(session.clientDesktopShell, undefined, "a helper hosts nothing");
  assert.equal(session.expiresAt, NOW + 8 * 60 * MINUTE);
  const names = session.workspaces.find((entry) => entry.workspaceId === "ws_supa").grantedNames;
  assert.deepEqual(names, ["leads", "dev"], "the names its bot holds");
});

test("removing the bot, or leaving the workspace it was made at, ends its helper", { skip }, () => {
  const removed = person();
  removed.bound.keep(helper(), NOW);
  removed.revoke("g_bot", 60);
  assert.equal(served(removed), null);
  const left = person();
  left.bound.keep(helper(), NOW);
  left.remove("reach", ["workspace:ws_supa"], 50);
  assert.equal(served(left), null);
});

test("ATTACK: a helper never stands on the app's own sign-in, a text's or a scheduled turn's", { skip }, () => {
  for (const clientId of ["context_console", "context_routines"]) {
    const store = person();
    store.put("connections", [bot({ grantId: "g_own", clientId, tokenHash: hex("5e"), refreshHash: hex("6f"), machine: null })]);
    store.bound.keep(helper({ grantId: "g_own" }), NOW);
    assert.equal(served(store), null, clientId);
  }
});

test("an ended token stays ended, also when its own keep lands after", { skip }, () => {
  const store = person();
  store.bound.keep(run(), NOW);
  assert.deepEqual(store.bound.end(`${BOUND_PREFIX}${TOKEN}`, NOW), { revoked: true });
  assert.equal(served(store), null);
  assert.deepEqual(store.bound.keep(run(), NOW), { kept: false });
  assert.deepEqual(store.bound.end(`${BOUND_PREFIX}${hex("7a")}`, NOW), { revoked: true });
  assert.deepEqual(store.bound.keep(run({ tokenHash: hex("7a") }), NOW), { kept: false });
  assert.equal(served(store, NOW, hex("7a")), null);
});

test("ATTACK: a malformed or too long-lived token is refused, and so is one past the most a person holds", { skip }, () => {
  const store = person();
  const bad = [
    null, {}, run({ kind: "owner" }), run({ tokenHash: "x" }), run({ grantId: "" }), run({ expiresAt: NOW + 60 * MINUTE }), run({ expiresAt: Infinity }), run({ at: undefined }), run({ at: NOW + 60 * MINUTE }),
    seat({ expiresAt: NOW + 20 * MINUTE }), seat({ seat: undefined }), seat({ seat: { ...SEAT, asks: [] } }), seat({ seat: { ...SEAT, mailboxId: "no" } }), seat({ seat: { ...SEAT, workspaceId: "" } }),
    helper({ expiresAt: NOW + 25 * 60 * MINUTE }), helper({ helper: undefined }), helper({ helper: { ...HELPER, note: "bots/../helpers/x.md" } }),
  ];
  for (const row of bad) assert.throws(() => store.bound.keep(row, NOW), AccessRowRefused, JSON.stringify(row));
  for (let n = 0; n < 1000; n += 1) store.bound.keep(run({ tokenHash: n.toString(16).padStart(64, "0") }), NOW);
  assert.throws(() => store.bound.keep(run(), NOW), AccessRowRefused);
  store.bound.end(`${BOUND_PREFIX}${"0".repeat(64)}`, NOW);
  assert.deepEqual(store.bound.keep(run({ tokenHash: hex("8b") }), NOW), { kept: true }, "one that ended makes room at once");
  assert.deepEqual(store.bound.keep(run({ expiresAt: NOW + 50 * MINUTE }), NOW + 21 * MINUTE), { kept: true }, "the ones past their time go first");
});

test("a person not switched yet has no session by one, and no list of connections ever shows it", { skip }, () => {
  const store = person();
  store.bound.keep(run(), NOW);
  assert.equal(JSON.stringify(store.list("connections")).includes("tex_machine_run"), false);
  store.setHome(ACCESS_HOMES.CONVEX);
  assert.equal(served(store), null);
});

test("the door's two calls, as the control plane makes them", { skip }, async () => {
  const store = { person: person(), rows: { pinWorkspace: (id) => assert.equal(id, "ws_dev") } };
  const client = personAccessClient(async (op, fields) => {
    const answer = await servePersonCall(store, op, fields, NOW);
    return { status: answer.status, ...(await answer.json()) };
  }, "ws_dev");
  assert.equal((await client.bound.keep(run())).kept, true);
  assert.notEqual(served(store.person), null);
  assert.equal((await client.connections.revoke(`${BOUND_PREFIX}${TOKEN}`, NOW)).revoked, true);
  assert.equal(served(store.person), null);
  assert.equal((await client.bound.keep({})).status, 422);
  assert.equal((await client.connections.revoke(`${BOUND_PREFIX}x`, NOW)).status, 422);
});
