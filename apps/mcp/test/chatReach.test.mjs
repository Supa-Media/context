/**
 * A GROUP CHAT REACHES THE WORKSPACES ITS PEOPLE SHARE, AND NO OTHER (decided by the owner, 2026-10-31;
 * docs/decisions/texting-assistant/groups.md, chat-homes.md).
 *
 * The control plane mints the chat's grant on the pinned workspace and returns the home as the default row, then one
 * row per shared workspace every person in the chat is a live member of, at the lowest role among them
 * (`apps/convex/functions/lib/textGroupReach.ts`). The gateway adds nothing of its own to that: a tool call names a
 * workspace with `context: "@slug"` and can reach only the grant's own rows. The reach's prompt and the turn's
 * reader are Tex's, and are tested with Tex.
 *
 *  - `context` naming a reach row opens it, at team tier, with the row's role clamping writes;
 *  - `context` naming a workspace outside the rows is refused with the answer for a workspace that does not exist;
 *  - a row of the reach carries no granted names, so the grant never holds `context:private` there;
 *  - the asker's own personal workspace reads at the private tier, read only, and only for the group client.
 *
 * ## Sabotage record (run by hand; each must fail a test here)
 *
 *   `sessionForContext` falling back to the default for an unknown name -> "a forged context ..." fails
 *   `effectiveScopes` ignoring the row's role                           -> "a viewer in the chat ..." fails
 *   `sessionForContext` reading `askerOwn` wide again                   -> "the asker's own personal workspace ..." fails
 */
import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { resolveSession, sessionForContext, SCOPE_WRITE } from "../src/session.js";
import { canSee, READER_NAMES } from "../src/privacy/engine.js";
import { toolListChanges } from "../src/activity/changes.js";
import { listVisibleNoteKeys } from "../src/notes/visibleKeys.js";
import { AUDIT_PREFIX } from "../../../packages/shared/src/storageLayout.cjs";
import { createBucket } from "./agentActivityFixtures.mjs";

const TOKEN = `cat_chat_reach_${"0".repeat(24)}`;
const HOME = "tex/groups/orbit-lamp-river";
const ROW = "#00000000-0000-7000-8000-0000000000b2";

function home() {
  return { workspaceId: "ws_pin", slug: "context-lc", role: "editor", kind: "shared", grantedNames: ["#reads-as-chat", ROW, `${ROW}!edit`], homeOnly: true, chatHome: HOME };
}

/** A control plane whose grant is a chat's: the home, then the given reach rows. */
function controlPlane(rows) {
  return {
    async resolveSession() {
      return {
        grantId: "grant_chat",
        clientId: "context_texts_group",
        actorUserId: "user_sponsor",
        scopes: ["context:read", "context:write"],
        defaultWorkspaceId: "ws_pin",
        workspaces: [home(), ...rows],
      };
    },
  };
}

const A = { workspaceId: "ws_a", slug: "alpha", role: "owner", kind: "shared" };
const B = { workspaceId: "ws_b", slug: "beta", role: "editor", kind: "shared" };

test("a named context in reach opens at team tier, with no granted names", async () => {
  const session = await resolveSession(TOKEN, null, controlPlane([A, B]));
  const alpha = sessionForContext(session, "@alpha");
  assert.equal(alpha.workspaceId, "ws_a");
  assert.equal(alpha.scope, "team", "never the private tier, whatever the role");
  assert.ok(!alpha.scopes.includes("context:private"));
  assert.equal(alpha.grantedGroups.size, 0, "no granted names in a reach row");
});

test("a viewer in the chat makes that workspace read-only, and only that one", async () => {
  const viewer = { ...B, role: "member" };
  const session = await resolveSession(TOKEN, null, controlPlane([A, viewer]));
  assert.ok(!sessionForContext(session, "@beta").scopes.includes(SCOPE_WRITE), "member row: read only");
  assert.ok(sessionForContext(session, "@alpha").scopes.includes(SCOPE_WRITE), "the other workspace is unaffected");
});

test("a forged context naming a workspace outside the reach is refused as a missing one is", async () => {
  const session = await resolveSession(TOKEN, null, controlPlane([A]));
  const refusal = (name) => {
    try {
      sessionForContext(session, name);
    } catch (error) {
      return `${error.status}:${error.message}`;
    }
    return "allowed";
  };
  const missing = refusal("@no-such-workspace");
  assert.match(missing, /^403:/);
  for (const forged of ["@beta", "beta", "@some-personal-handle", "@../beta", "@alpha/../beta", "@ws_b"]) {
    assert.equal(refusal(forged), missing, forged);
  }
  // And at the door: a slug in the URL is judged the same way.
  await assert.rejects(resolveSession(TOKEN, "beta", controlPlane([A])), (error) => error.status === 403);
});

// The asker's own personal workspace, on their own ask. The control plane marks it `askerOwn`
// (`apps/convex/functions/lib/textGroupReach.ts` `askerOwnPersonal`) and holds it as a member's. From 2026-11-26 it read
// at the private tier; since 2026-11-30 (register P-8) it opens none of its notes to the chat (`session.js`
// `askerOwnNames`). Sabotage: put back `scope: "private"` for `askerOwn` in `sessionForContext`, or its names -> "opens
// none of its notes" fails; drop the client or kind check in `sessionPayload.js` -> "honoured for the group client
// alone" fails.
const OWN = { workspaceId: "ws_ada", slug: "ada", role: "member", kind: "personal", askerOwn: true, grantedNames: ["ada", "family"] };

/** Notes of every kind the asker's own workspace can hold, as its rules name them (`privacy/engine.js`). */
const OWN_RULES = [
  { prefix: "private", vis: "private" },
  { prefix: "family", vis: "@family" },
  { prefix: "shared", vis: "team" },
  { prefix: "named.md", vis: "@ada" },
];

test("the asker's own personal workspace opens none of its notes to the chat, read only, never as its owner", async () => {
  const session = await resolveSession(TOKEN, null, controlPlane([A, OWN]));
  const own = sessionForContext(session, "@ada");
  assert.notEqual(own.scope, "private", "never the private tier");
  for (const key of ["private/diary.md", "family/plan.md", "shared/list.md", "named.md", "index.md"]) {
    assert.equal(canSee(key, own.scope, OWN_RULES, new Map(), own.grantedGroups), false, key);
  }
  assert.equal(own.chatNames, null, "no chat names to read its rules by");
  assert.equal(own.askerOwn, true, "still known as the asker's own, for a send as their own account");
  assert.ok(!own.scopes.includes(SCOPE_WRITE), "read only");
  assert.ok(!own.scopes.includes("context:private"), "the grant never holds the private scope");
  assert.equal(own.role, "member", "never passes for the person themselves");
  assert.equal(sessionForContext(session, "@alpha").scope, "team", "every other row stays at team");
});

test("askerOwn is honoured for the group client alone, on a personal row held below owner", async () => {
  const forged = (row, clientId = "context_texts_group") => ({
    async resolveSession() {
      return { grantId: "g", clientId, actorUserId: "u", scopes: ["context:read", "context:write"], defaultWorkspaceId: "ws_pin", workspaces: [home(), row] };
    },
  });
  // A shared workspace marked askerOwn stays at team.
  const shared = await resolveSession(TOKEN, null, forged({ ...A, askerOwn: true }));
  assert.equal(sessionForContext(shared, "@alpha").askerOwn, undefined);
  // An owner's row marked askerOwn is not honoured either.
  const owner = await resolveSession(TOKEN, null, forged({ ...OWN, role: "owner" }));
  assert.equal(sessionForContext(owner, "@ada").askerOwn, undefined);
  // Any other client: not honoured.
  const other = {
    async resolveSession() {
      return { grantId: "g", clientId: "some_ai_client", actorUserId: "u", scopes: ["context:read"], defaultWorkspaceId: "ws_a", workspaces: [A, OWN] };
    },
  };
  assert.equal(sessionForContext(await resolveSession(TOKEN, null, other), "@ada").askerOwn, undefined);
});

// A note of the asker's own workspace shared by name with every person in the chat (P-8, F2; Patrick, 2026-11-30):
// shared by name with members is not shared with the chat, so it stays closed to the group through either way the
// workspace is opened (a `context` argument, or the URL form), and through the tools' own judging: a read (`canSee` with
// the reader's names), a search or list (`listVisibleNoteKeys`) and the change feed (`toolListChanges`).
// Sabotage: give `askerOwn` its row's names back (`grantedGroupsOf(covered.grantedNames)`) in either form -> fails.
const NAMED_ROW = "#00000000-0000-7000-8000-0000000000c3";

test("a note shared by name with every chat member stays closed to the chat, through every form and tool", async () => {
  const row = { ...OWN, grantedNames: ["ada", "family", NAMED_ROW, `${NAMED_ROW}!edit`] };
  const rules = [...OWN_RULES, { prefix: "to-everyone.md", vis: `@${NAMED_ROW}` }];
  const viaContext = sessionForContext(await resolveSession(TOKEN, null, controlPlane([A, row])), "@ada");
  const viaUrl = await resolveSession(TOKEN, "ada", controlPlane([A, row]));
  assert.equal(viaUrl.workspaceId, "ws_ada", "the URL form opened the asker's own workspace");
  for (const [form, own] of [["context", viaContext], ["url", viaUrl]]) {
    assert.ok(!own.grantedGroups.has(`@${NAMED_ROW}`), `${form}: the row's name is not the chat's`);
    const tagged = rules.map((rule) => ({ ...rule }));
    tagged[READER_NAMES] = own.grantedGroups;
    assert.equal(canSee("to-everyone.md", own.scope, tagged, new Map()), false, `${form}: read`);
    const store = createBucket();
    store.seed("to-everyone.md", "# For everyone\n");
    store.seed(`${AUDIT_PREFIX}2026-11-30T06-00-00Z-a.json`, JSON.stringify({ at: "2026-11-30T06:00:00Z", action: "update_note", paths: ["to-everyone.md"], details: { team_visible: true } }));
    assert.deepEqual((await listVisibleNoteKeys(store, own.scope, tagged, new Map())).map(({ key }) => key), [], `${form}: search and list`);
    assert.doesNotMatch(JSON.stringify(await toolListChanges(store, own.scope, tagged, new Map(), 20)), /to-everyone/, `${form}: list_changes`);
  }
});
