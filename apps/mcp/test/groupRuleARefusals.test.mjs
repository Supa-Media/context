// Rule A for Tex group chats, the rest of the gateway half (`CONTEXT_GROUP_RULE_A`,
// `docs/decisions/texting-assistant/group-rule-a.md`; the interface Tex's leg reads): the `view_only` refusal and its
// words, `askerCanOpen` on a note the room cannot open, a personal note shared by name with everyone, the team-tier cap
// lifted for an all-owner room, and `roomRoles` / `askerRole` carried to Tex while each person's names are not.
// Made-up workspaces and people only.
//
// Sabotage record (run by hand; each must fail a test here):
//   `viewOnlyRefusal` returning null                         -> "a viewer's change is refused as view_only" fails
//   cross-context `move_note` skipping `viewOnlyRefusal`    -> "a move or rename from a viewer is refused as view_only" fails
//   cross-context `move_note` skipping the destination's `viewOnlyRefusal`
//                                                            -> "a move from a writable context into a room it only views ..." fails
//   `withAskerCanOpen` skipping the asker's own `canSee`      -> "askerCanOpen only when the asker alone could open it" fails
//   `roomReading` dropping the guest marker on `askerOwn`     -> "a personal note opens only when shared by name with everyone" fails
//   `roomReading` letting the asker write `askerOwn`          -> "a personal note opens only ..." (role member) fails
//   `roomRolesOf` keeping a name with an `@`                  -> "roomRoles and askerRole reach the session" fails
//   `texSessionAction` keeping `people`                       -> "Tex is told roles, never each person's names" fails
import test from "node:test";
import assert from "node:assert/strict";

import { roomReading, sessionFromPayload } from "../src/session.js";
import { canSee } from "../src/privacy/engine.js";
import { callToolForSession } from "../src/tools/session.js";
import { VIEW_ONLY, VIEW_ONLY_TEXT, viewOnlyRefusal, withAskerCanOpen } from "../src/tools/roomRefusal.js";
import { texSessionAction } from "../src/tools/texSession.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";

const TOKEN = "made-up-token-0123456789";
const GROUP = "context_texts_group";
const SCOPES = ["context:read", "context:write"];
const person = (userId, role, grantedNames = []) => ({ userId, role, tier: role === "owner" ? "private" : "team", grantedNames });

function payload(people, { actorUserId = "u-ana", extra = {} } = {}) {
  return {
    grantId: "g-made-up",
    clientId: GROUP,
    actorUserId,
    scopes: SCOPES,
    defaultWorkspaceId: "w-meadow",
    workspaces: [{ workspaceId: "w-meadow", slug: "meadow-made-up", role: "member", kind: "shared", grantedNames: [], people, ...extra }],
  };
}

const text = (result) => (result.content || []).map((part) => part.text).join("\n");

function memoryStore(notes, rules) {
  const files = new Map(Object.entries(notes));
  const store = {
    async get(key) {
      if (!files.has(key)) return null;
      const body = files.get(key);
      return { etag: `e-${key}`, text: async () => body, size: body.length };
    },
    async head(key) {
      return files.has(key) ? { etag: `e-${key}`, size: files.get(key).length } : null;
    },
    async list() {
      return { objects: [...files.keys()].map((key) => ({ key, size: 1, etag: `e-${key}` })), truncated: false };
    },
  };
  return withPrivacyAuthority(store, { rules });
}

const RULES = { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "shared", visibility: "team" }, { prefix: "owners", visibility: "private" }], notes: [] };

test("a viewer's change is refused as view_only, in the words Tex says", async () => {
  const room = [person("u-ana", "member"), person("u-ben", "editor")];
  const viewer = sessionFromPayload(payload(room), null, TOKEN);
  const refused = viewOnlyRefusal(viewer);
  assert.equal(refused.isError, true);
  assert.equal(refused.refusal, VIEW_ONLY);
  assert.match(text(refused), /You can view it but not edit it/);
  assert.doesNotMatch(text(refused), /unauthori[sz]ed|permission denied/i);
  // Through the one write gate every tool call passes.
  const store = memoryStore({ "shared/plan.md": "# Plan\n" }, RULES);
  const result = await callToolForSession({ name: "write_note", arguments: { path: "shared/plan.md", content: "# Plan\n\nchanged\n" } }, store, viewer);
  assert.equal(result.refusal, VIEW_ONLY);
  assert.match(text(result), new RegExp(VIEW_ONLY_TEXT));
  // The editor's ask is not refused here.
  const editor = sessionFromPayload(payload(room, { actorUserId: "u-ben" }), null, TOKEN);
  assert.equal(viewOnlyRefusal(editor), null);
  // Rule A off (no people): no room, today's refusal stands.
  assert.equal(viewOnlyRefusal(sessionFromPayload(payload(undefined), null, TOKEN)), null);
});

test("a move or rename from a viewer is refused as view_only, on both move routes", async () => {
  const room = [person("u-ana", "member"), person("u-ben", "editor")];
  const viewer = sessionFromPayload(payload(room), null, TOKEN);
  const store = memoryStore({ "shared/plan.md": "# Plan\n" }, RULES);
  store.openContext = async () => ({ session: viewer, store });
  // Inside one context: the one write gate.
  for (const call of [
    { name: "move_note", arguments: { source: "shared/plan.md", destination: "shared/renamed.md" } },
    { name: "move_folder", arguments: { source: "shared", destination: "moved" } },
  ]) {
    const result = await callToolForSession(call, store, viewer);
    assert.equal(result.refusal, VIEW_ONLY, call.name);
    assert.doesNotMatch(text(result), /unauthori[sz]ed|permission denied/i);
  }
  // Naming a context: routed before the write gate, refused the same way.
  const across = await callToolForSession(
    { name: "move_note", arguments: { source: "shared/plan.md", destination: "shared/renamed.md", source_context: "@meadow-made-up", destination_context: "@meadow-made-up" } },
    store,
    viewer,
  );
  assert.equal(across.refusal, VIEW_ONLY);
  assert.doesNotMatch(text(across), /unauthori[sz]ed|permission denied/i);
});

test("a move from a writable context into a room it only views is refused as view_only", async () => {
  // A one-session move is refused at its source first; only a writable source reaches the destination's check.
  const editor = sessionFromPayload(payload([person("u-ana", "editor"), person("u-ben", "editor")]), null, TOKEN);
  const orchard = payload([person("u-ana", "member"), person("u-ben", "editor")]);
  orchard.defaultWorkspaceId = "w-orchard";
  orchard.workspaces[0] = { ...orchard.workspaces[0], workspaceId: "w-orchard", slug: "orchard-made-up" };
  const viewer = sessionFromPayload(orchard, null, TOKEN);
  assert.equal(viewOnlyRefusal(editor), null, "the source is writable");
  assert.equal(viewer.room?.askerCanEdit, false, "the destination is a room the asker only views");
  const source = memoryStore({ "shared/plan.md": "# Plan\n" }, RULES);
  const destination = memoryStore({}, RULES);
  const contexts = { "@meadow-made-up": { session: editor, store: source }, "@orchard-made-up": { session: viewer, store: destination } };
  source.openContext = async (name) => contexts[name];
  const result = await callToolForSession(
    { name: "move_note", arguments: { source: "shared/plan.md", destination: "shared/plan.md", source_context: "@meadow-made-up", destination_context: "@orchard-made-up" } },
    source,
    editor,
  );
  assert.equal(result.refusal, VIEW_ONLY);
  assert.match(text(result), new RegExp(VIEW_ONLY_TEXT));
  assert.doesNotMatch(text(result), /unauthori[sz]ed|permission denied/i);
});

test("askerCanOpen only when the asker alone could open it, and the note is still refused", async () => {
  const store = memoryStore({ "owners/forms/serving.md": "# Serving\n", "shared/plan.md": "# Plan\n" }, RULES);
  const notFound = { isError: true, content: [{ type: "text", text: "not found" }] };
  const mixed = sessionFromPayload(payload([person("u-ana", "owner"), person("u-cal", "member")]), null, TOKEN);
  assert.equal(canSee("owners/forms/serving.md", mixed.scope, [{ prefix: "owners", vis: "private" }], new Map(), mixed.grantedGroups), false);
  const marked = await withAskerCanOpen(notFound, { path: "owners/forms/serving.md" }, { target: mixed, targetStore: store });
  assert.equal(marked.isError, true);
  assert.equal(marked.askerCanOpen, true);
  assert.match(text(marked), /^not found/);
  assert.doesNotMatch(text(marked), /serving/);
  // The member asking: they could not open it alone either.
  const calAsks = sessionFromPayload(payload([person("u-ana", "owner"), person("u-cal", "member")], { actorUserId: "u-cal" }), null, TOKEN);
  assert.equal((await withAskerCanOpen(notFound, { path: "owners/forms/serving.md" }, { target: calAsks, targetStore: store })).askerCanOpen, undefined);
  // A note that is not there is a plain miss for everyone.
  assert.equal((await withAskerCanOpen(notFound, { path: "owners/nothing.md" }, { target: mixed, targetStore: store })).askerCanOpen, undefined);
  // No room: never marked.
  const off = sessionFromPayload(payload(undefined), null, TOKEN);
  assert.equal((await withAskerCanOpen(notFound, { path: "owners/forms/serving.md" }, { target: off, targetStore: store })).askerCanOpen, undefined);
});

test("an all-owner room reads and edits an owners-only note (the team-tier cap is lifted)", () => {
  const owners = sessionFromPayload(payload([person("u-ana", "owner"), person("u-ben", "owner")]), null, TOKEN);
  assert.equal(owners.scope, "private");
  assert.equal(owners.scopes.includes("context:write"), true);
  assert.equal(owners.scopes.includes("context:private"), false);
  assert.equal(canSee("owners/forms/serving.md", owners.scope, [{ prefix: "owners", vis: "private" }], new Map(), owners.grantedGroups), true);
  assert.equal(viewOnlyRefusal(owners), null);
});

test("a personal note opens only when it is shared by name with everyone; unshared stays hidden", () => {
  const rules = [{ prefix: "journal", vis: "private" }, { prefix: "lists", vis: "team" }];
  const overrides = new Map([
    ["trips/plan.md", "@#trip-made-up-01"],
    ["trips/gift.md", "@#gift-made-up-02"],
  ]);
  // The asker owns it; the control plane hands them the row tokens the others hold (`ownerRoomNames`).
  const entry = {
    askerOwn: true,
    people: [person("u-ana", "owner", ["#trip-made-up-01"]), person("u-ben", "member", ["#trip-made-up-01"]), person("u-cal", "member", ["#trip-made-up-01", "#gift-made-up-02"])],
  };
  const room = roomReading(entry, "u-ana", SCOPES);
  assert.equal(room.role, "member", "never written from a chat");
  assert.equal(room.scope, "team", "never read at private from a chat");
  const sees = (path) => canSee(path, room.scope, rules, overrides, room.grantedGroups);
  assert.equal(sees("trips/plan.md"), true, "shared by name with everyone");
  assert.equal(sees("trips/gift.md"), false, "shared with one of them only");
  assert.equal(sees("journal/today.md"), false, "unshared");
  assert.equal(sees("lists/groceries.md"), false, "a team note of a personal workspace is its owner's alone");
});

test("roomRoles and askerRole reach the session, and malformed ones are refused", () => {
  const roomRoles = [{ person: "Ana Made-Up", role: "owner" }, { person: "cal-made-up", role: "member" }];
  const session = sessionFromPayload(payload([person("u-ana", "owner"), person("u-cal", "member")], { extra: { roomRoles, askerRole: "owner" } }), null, TOKEN);
  assert.deepEqual(session.workspaces[0].roomRoles, roomRoles);
  assert.equal(session.workspaces[0].askerRole, "owner");
  assert.throws(() => sessionFromPayload(payload([person("u-ana", "owner")], { extra: { roomRoles: [{ person: "ana@example.invalid", role: "owner" }] } }), null, TOKEN));
  assert.throws(() => sessionFromPayload(payload([person("u-ana", "owner")], { extra: { askerRole: "boss" } }), null, TOKEN));
  // Without people (rule A off), roles are not carried.
  const off = sessionFromPayload(payload(undefined, { extra: { roomRoles, askerRole: "owner" } }), null, TOKEN);
  assert.equal(off.workspaces[0].roomRoles, undefined);
});

test("Tex is told roles, never each person's names", async () => {
  const roomRoles = [{ person: "Ana Made-Up", role: "owner" }];
  const session = sessionFromPayload(payload([person("u-ana", "owner", ["crew-made-up"])], { extra: { roomRoles, askerRole: "owner" } }), null, TOKEN);
  const answer = await texSessionAction({}, session, {});
  const row = answer.structuredContent.session.workspaces[0];
  assert.equal(row.people, undefined);
  assert.deepEqual(row.roomRoles, roomRoles);
  assert.equal(row.askerRole, "owner");
  assert.equal(answer.structuredContent.session.room, undefined);
  const guests = sessionFromPayload(payload(undefined, { extra: { readers: [{ userId: "u-ana", role: "owner" }, { userId: "u-cal", role: "member" }] } }), null, TOKEN);
  assert.deepEqual(guests.workspaces[0].readers.map((reader) => reader.userId), ["u-ana", "u-cal"]);
  assert.equal((await texSessionAction({}, guests, {})).structuredContent.session.workspaces[0].readers, undefined);
});
