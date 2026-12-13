// Rule A for Tex group chats (`CONTEXT_GROUP_RULE_A`, `docs/decisions/texting-assistant/group-rule-a.md`): a note opens to
// the chat only when it opens for every person in it, and a write goes only where the asker's own role can write.
// The gateway half's one check point is `session.js` `roomReading`; these judge it through the session a token resolves
// to and `canSee`, as every call site does. Made-up workspaces and people only.
//
// Each fails on main (no `people` reaches the session there, so the row's lowest role and empty names decide) and
// passes with the control plane sending people (flag on). What each catches:
//   one person's tier deciding for all           -> "a private note stays shut while one person is not an owner"
//   the union of names instead of the intersection -> "a named note opens only when every team-tier person holds it"
//   a row token judged by tier                   -> "a sealed note opens only through a token every person holds"
//   the room's lowest role deciding writes        -> "the asker's own role decides writes"
//   people honoured from another client           -> "only a group chat's grant carries a room"
import test from "node:test";
import assert from "node:assert/strict";

import { roomReading, sessionForContext, sessionFromPayload } from "../src/session.js";
import { canSee } from "../src/privacy/engine.js";

const TOKEN = "made-up-token-0123456789";
const GROUP = "context_texts_group";
const ALL_SCOPES = ["context:read", "context:write", "context:private"];

const person = (userId, role, grantedNames = []) => ({ userId, role, tier: role === "owner" ? "private" : "team", grantedNames });

function payload(people, { clientId = GROUP, actorUserId = "u-ana", scopes = ALL_SCOPES, role = "member" } = {}) {
  return {
    grantId: "g-made-up",
    clientId,
    actorUserId,
    scopes,
    defaultWorkspaceId: "w-meadow",
    workspaces: [
      { workspaceId: "w-meadow", slug: "meadow-made-up", role, kind: "shared", grantedNames: [], ...(people ? { people } : {}) },
      { workspaceId: "w-brook", slug: "brook-made-up", role, kind: "shared", grantedNames: [], ...(people ? { people } : {}) },
    ],
  };
}

const RULES = [
  { prefix: "shared", vis: "team" },
  { prefix: "owners", vis: "private" },
  { prefix: "crew", vis: "@crew-made-up" },
  { prefix: "sealed", vis: "@#sealed-chats" },
];
const OVERRIDES = new Map([["sealed/home.md", "@#home-made-up-01"]]);
const sees = (session, path) => canSee(path, session.scope, RULES, OVERRIDES, session.grantedGroups);

test("a private note stays shut while one person is not an owner, and opens when all are", () => {
  const mixed = sessionFromPayload(payload([person("u-ana", "owner"), person("u-ben", "member")]), null, TOKEN);
  assert.equal(mixed.scope, "team");
  assert.equal(sees(mixed, "shared/plan.md"), true);
  assert.equal(sees(mixed, "owners/salary.md"), false);
  const owners = sessionFromPayload(payload([person("u-ana", "owner"), person("u-ben", "owner")]), null, TOKEN);
  assert.equal(owners.scope, "private");
  assert.equal(sees(owners, "owners/salary.md"), true);
  // The team-tier cap is lifted for an all-owner room: a group grant is minted without context:private and still reads
  // private here, while its scopes never gain context:private (the texts backup and owner-scope checks stay shut).
  const capped = sessionFromPayload(payload([person("u-ana", "owner"), person("u-ben", "owner")], { scopes: ["context:read", "context:write"] }), null, TOKEN);
  assert.equal(capped.scope, "private");
  assert.equal(capped.scopes.includes("context:private"), false);
});

test("a named note opens only when every team-tier person holds the name", () => {
  const one = sessionFromPayload(payload([person("u-ana", "editor", ["crew-made-up"]), person("u-ben", "member")]), null, TOKEN);
  assert.equal(sees(one, "crew/roster.md"), false, "the asker alone holding the name must not open it to the chat");
  const both = sessionFromPayload(payload([person("u-ana", "editor", ["crew-made-up"]), person("u-ben", "member", ["crew-made-up"])]), null, TOKEN);
  assert.equal(sees(both, "crew/roster.md"), true);
  // An owner opens a named note by tier, so their missing name does not shut it for the rest.
  const withOwner = sessionFromPayload(payload([person("u-ana", "owner"), person("u-ben", "member", ["crew-made-up"])]), null, TOKEN);
  assert.equal(sees(withOwner, "crew/roster.md"), true);
});

test("a sealed note opens only through a token every person holds, owners included", () => {
  const partial = sessionFromPayload(payload([person("u-ana", "owner"), person("u-ben", "owner", ["#home-made-up-01"])]), null, TOKEN);
  assert.equal(sees(partial, "sealed/home.md"), false);
  const all = sessionFromPayload(payload([person("u-ana", "owner", ["#home-made-up-01"]), person("u-ben", "member", ["#home-made-up-01"])]), null, TOKEN);
  assert.equal(sees(all, "sealed/home.md"), true);
});

test("the asker's own role decides writes; a viewer asker reads only", () => {
  const room = [person("u-ana", "member"), person("u-ben", "editor")];
  const viewer = sessionFromPayload(payload(room, { role: "member" }), null, TOKEN);
  assert.equal(viewer.role, "member");
  assert.equal(viewer.scopes.includes("context:write"), false);
  const editor = sessionFromPayload(payload(room, { actorUserId: "u-ben", role: "member" }), null, TOKEN);
  assert.equal(editor.role, "editor");
  assert.equal(editor.scopes.includes("context:write"), true);
  assert.equal(roomReading({ people: room }, "u-ben", ALL_SCOPES).askerCanEdit, true);
  // An asker missing from the room reads as a member.
  assert.equal(roomReading({ people: room }, "u-zed", ALL_SCOPES).role, "member");
  // The same holds on another covered workspace (`sessionForContext`).
  const sibling = sessionForContext(viewer, "@brook-made-up");
  assert.equal(sibling.role, "member");
  assert.equal(sibling.scopes.includes("context:write"), false);
});

test("only a group chat's grant carries a room; flag off reads as today", () => {
  const other = sessionFromPayload(payload([person("u-ana", "owner"), person("u-ben", "owner")], { clientId: "made-up-client", role: "member" }), null, TOKEN);
  assert.equal(other.role, "member");
  assert.equal(other.scope, "team");
  const off = sessionFromPayload(payload(null, { role: "editor" }), null, TOKEN);
  assert.equal(off.role, "editor");
  assert.equal(off.scope, "team");
  assert.equal(sees(off, "owners/salary.md"), false);
  assert.throws(() => sessionFromPayload(payload([person("u-ana", "editor")].map((p) => ({ ...p, tier: "private" }))), null, TOKEN));
  assert.throws(() => sessionFromPayload(payload([]), null, TOKEN));
});
