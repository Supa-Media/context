// A Tex group chat's connection in the object of the person it acts as (src/workspaceStore/chatConnection.js): the
// session it answers is the one the control plane minted, whole and with none of the person's own workspaces; two turns'
// tokens stand side by side; and nothing is kept that a chat may not hold.
//
// Sabotage, each confirmed to fail here: the person's own `reach` read for a chat; the row keyed by its grant; `paused`
// not asked; the sixteen minutes, the home first, the setup row, the names elsewhere or the readers not checked.
import { test } from "node:test";
import assert from "node:assert/strict";

import { chatSessionFor, checkChatConnection } from "../src/workspaceStore/chatConnection.js";
import { personRows, sessionFor } from "../src/workspaceStore/personRows.js";
import { sessionForContext, sessionFromPayload } from "../src/session.js";
import { normalizeSession } from "../src/sessionPayload.js";
import { durableSqlite } from "./durableSqlite.mjs";

const HOME_NOTE = "0190aaaa-0000-7000-8000-0000000000c1";
const KEY = "c".repeat(64);
const HOME = { workspaceId: "ws_pin", slug: "pin", role: "editor", kind: "shared", grantedNames: ["reads-as-chat", `#${HOME_NOTE}`, `#${HOME_NOTE}!edit`], chatHome: "tex/groups/blue-harbour", homeOnly: true };
const TEAM = { workspaceId: "ws_team", slug: "team", role: "member", kind: "shared", people: [{ userId: "u_ada", role: "editor", tier: "team", grantedNames: ["crew"] }, { userId: "u_bo", role: "member", tier: "team", grantedNames: [] }], roomRoles: [{ person: "Ada", role: "editor" }, { person: "Bo", role: "member" }], askerRole: "editor" };
const GUESTS = { workspaceId: "ws_guests", slug: "guests", role: "member", kind: "shared", readers: ["u_ada", "u_bo"] };
const OWN = { workspaceId: "ws_ada", slug: "ada", role: "member", kind: "personal", askerOwn: true };

const row = (seed, { chat = {}, ...more } = {}) => ({
  grantId: `chat_${seed.repeat(32)}`, clientId: "context_texts_group", clientName: "Tex (group chats)", workspaceId: "ws_pin", scopes: ["context:read", "context:write"],
  tokenHash: seed.repeat(64), refreshHash: "f".repeat(64), expiresAt: Date.now() + 15 * 60_000, status: "active", createdAt: 1, at: 1, ...more,
  chat: { grantId: "g_chat", key: KEY, taggerId: "u_ada", taggerStaff: true, workspaces: [HOME, TEAM, OWN], ...chat },
});

function ada() {
  const people = personRows(durableSqlite().sql);
  people.pin("u_ada");
  people.setHome("object");
  people.put("reach", [
    { workspaceId: "ws_ada", slug: "ada", kind: "personal", role: "owner", groups: [], at: 1 },
    { workspaceId: "ws_secret", slug: "secret", kind: "shared", role: "owner", groups: [], at: 1 },
  ]);
  return people;
}
const texting = (paused) => ({ phoneHashes: ["9".repeat(64)], paused, scopes: ["context:read"], at: paused ? 2 : 1 });

test("a chat's token answers the chat's session, and nothing else of the person it acts as", () => {
  const people = ada();
  assert.equal(people.put("connections", [row("a")]).kept, 1);
  const payload = sessionFor(people, "a".repeat(64));
  assert.deepEqual(payload.workspaces, [HOME, TEAM, OWN]);
  const session = normalizeSession(payload);
  assert.deepEqual([session.grantId, session.actorUserId, session.texChatId, session.texTaggerId, session.texTaggerStaff], ["g_chat", "u_ada", KEY, "u_ada", true]);
  assert.deepEqual(session.setupReach.chatHome, HOME.chatHome);
  const reading = sessionFromPayload(session, null, "made-up-token-0123456789");
  assert.equal(sessionForContext(reading, "@team").room.askerCanEdit, true);
  assert.throws(() => sessionForContext(reading, "@secret"));
  assert.equal(sessionFor(people, "a".repeat(64), Date.now() + 16 * 60_000), null, "past its time");
});

test("a second turn's token leaves the first one's as it was, and both end by themselves", () => {
  const people = ada();
  people.put("connections", [row("a")]);
  people.put("connections", [row("b", { chat: { workspaces: [HOME] } })]);
  assert.equal(sessionFor(people, "a".repeat(64)).workspaces.length, 3);
  assert.equal(sessionFor(people, "b".repeat(64)).workspaces.length, 1);
  const real = Date.now;
  try {
    Date.now = () => real() + 20 * 60_000;
    people.put("connections", [row("d")]);
  } finally {
    Date.now = real;
  }
  assert.deepEqual(people.live("connections").map((held) => held.grantId), [`chat_${"d".repeat(32)}`]);
});

test("texting paused, or the turn ended, ends it at once; a full copy of the person's connections doesn't", async () => {
  const people = ada();
  people.put("connections", [row("a")]);
  people.snapshot("connections", { epoch: "e1", rows: [], last: true });
  assert.notEqual(sessionFor(people, "a".repeat(64)), null);
  assert.equal((await people.digest("connections")).copied.count, 0, "it is no part of the copy");
  people.texting.put(texting(false));
  assert.notEqual(sessionFor(people, "a".repeat(64)), null);
  people.texting.put(texting(true));
  assert.equal(sessionFor(people, "a".repeat(64)), null);
  const other = ada();
  other.put("connections", [row("a")]);
  other.revoke(`chat_${"a".repeat(32)}`, 5);
  assert.equal(sessionFor(other, "a".repeat(64)), null);
  assert.equal(JSON.stringify(other.list("connections")).includes("blue-harbour"), false, "a list says nothing of the chat");
});

test("what a chat may not hold is refused", () => {
  const refused = {
    "another client's": row("a", { clientId: "context_texts" }),
    "keyed by its grant": row("a", { grantId: "g_chat" }),
    "longer than a turn": row("a", { expiresAt: Date.now() + 60 * 60_000 }),
    "private notes": row("a", { scopes: ["context:read", "context:private"] }),
    "no chat": { ...row("a"), chat: undefined },
    "no key": row("a", { chat: { key: "blue" } }),
    "no home": row("a", { chat: { workspaces: [TEAM] } }),
    "home not first": row("a", { chat: { workspaces: [TEAM, HOME] } }),
    "home elsewhere": row("a", { workspaceId: "ws_team" }),
    "setup row": row("a", { chat: { workspaces: [HOME, { ...HOME, workspaceId: "ws_x", homeOnly: undefined, setupOnly: true }] } }),
    "home twice": row("a", { chat: { workspaces: [HOME, HOME] } }),
    "names elsewhere": row("a", { chat: { workspaces: [HOME, { ...TEAM, grantedNames: ["crew"] }] } }),
    "a personal workspace as its owner": row("a", { chat: { workspaces: [HOME, { ...OWN, role: "owner" }] } }),
    "somebody's personal workspace": row("a", { chat: { workspaces: [HOME, { ...OWN, askerOwn: undefined }] } }),
    "nobody it is read for": row("a", { chat: { workspaces: [HOME, { ...GUESTS, readers: undefined }] } }),
    "an odd person": row("a", { chat: { workspaces: [HOME, { ...TEAM, people: [{ userId: "u_ada", role: "member", tier: "private", grantedNames: [] }] }] } }),
  };
  for (const [what, one] of Object.entries(refused)) assert.throws(() => checkChatConnection(one), { name: "AccessRowRefused" }, what);
  const kept = checkChatConnection(row("a", { chat: { workspaces: [HOME, GUESTS], extra: 1 } }));
  assert.deepEqual(kept.chat, { grantId: "g_chat", key: KEY, workspaces: [HOME, GUESTS], taggerId: "u_ada", taggerStaff: true });
  assert.deepEqual(normalizeSession(chatSessionFor(kept, "u_ada")).workspaces[1].readers, GUESTS.readers);
});
