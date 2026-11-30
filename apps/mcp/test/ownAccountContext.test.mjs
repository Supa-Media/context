/**
 * A `context` on the tools that only act as the person's own account (`src/tools/ownAccountTarget.js`): send_email,
 * google_chat, calendar_event and forward_rule. Tex passes `context` because every other tool takes one, and was
 * refused "Not sent: send_email takes no context" (2026-11) for a context naming its own person's workspace. That one
 * is a no-op now: the call runs on the connection's own store, as with none. Any other workspace is still refused.
 *
 * Sabotage record: making `ownAccountRoute` keep the addressed store fails "an own-account tool naming its own
 * account runs on the connection's own store"; making `namesOwnAccount` true for a shared workspace fails both.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { call, textOf, createEgressWorld, TOKEN_MCP, TOKEN_TEXTS } from "./agentEgressFixtures.mjs";
import { namesOwnAccount, ownAccountRoute } from "../src/tools/ownAccountTarget.js";

const EMAIL = { to: ["jo@example.com"], subject: "Thursday", body: "Hi Jo,\n\nThursday works.\n\nAda" };
const TEAM_TOKEN = `cat_egress_teamtex_${"0".repeat(21)}`;
const REFUSED = /never from another workspace|never another workspace's/;

test("namesOwnAccount: the session's own, or a personal workspace it owns or asks from; never a shared one", () => {
  const session = { workspaceId: "w_own" };
  assert.equal(namesOwnAccount(session, session), true);
  assert.equal(namesOwnAccount(session, { workspaceId: "w_own" }), true);
  assert.equal(namesOwnAccount(session, { workspaceId: "w_mine", workspaceKind: "personal", role: "owner" }), true);
  assert.equal(namesOwnAccount(session, { workspaceId: "w_asker", workspaceKind: "personal", role: "member", askerOwn: true }), true);
  assert.equal(namesOwnAccount(session, { workspaceId: "w_team", workspaceKind: "shared", role: "owner" }), false);
  assert.equal(namesOwnAccount(session, { workspaceId: "w_theirs", workspaceKind: "personal", role: "editor" }), false);
});

test("through the door: the person's own workspace by name is a no-op, a shared one is refused", async () => {
  const world = await createEgressWorld();
  const { env, controlPlane } = world;
  try {
    controlPlane.flags.emailSender = "ada@gmail.example";
    controlPlane.flags.calendarAddress = "ada@gmail.example";
    // Tex naming its own person's workspace: the same answer as naming none.
    const none = await call(env, TOKEN_TEXTS, "send_email", EMAIL);
    const own = await call(env, TOKEN_TEXTS, "send_email", { ...EMAIL, context: "@egress" });
    assert.doesNotMatch(textOf(own), REFUSED);
    assert.equal(own.isError, none.isError);
    // A shared workspace is never the account an email goes from.
    for (const [name, args] of [
      ["send_email", { ...EMAIL, context: "@egress-team" }],
      ["calendar_event", { action: "create", title: "x", start: "2026-12-01T10:00:00-05:00", context: "@egress-team" }],
      ["google_chat", { action: "send", space: "spaces/AAA", text: "hi", context: "@egress-team" }],
    ]) {
      const refused = await call(env, TOKEN_MCP, name, args);
      assert.equal(refused.isError, true, name);
      assert.match(textOf(refused), REFUSED, name);
    }
    // A grant on a shared workspace naming its person's own personal workspace acts as the grant itself, never refused
    // for the context (the calendar is checked on the grant's own session).
    await controlPlane.addGrant({
      accessToken: TEAM_TOKEN,
      workspaceId: "ws_egress_team",
      role: "editor",
      scopes: ["context:read", "context:write", "context:private"],
      clientId: "context_texts",
      clientName: "Context (texts)",
      userId: "user_egress",
      alsoMemberOf: [{ workspaceId: "ws_egress", role: "owner" }],
    });
    const before = controlPlane.calendarCalls.length;
    const named = await call(env, TEAM_TOKEN, "calendar_event", { action: "create", title: "Dentist", start: "2026-12-01T10:00:00-05:00", context: "@egress" });
    assert.doesNotMatch(textOf(named), REFUSED);
    const reached = controlPlane.calendarCalls.slice(before);
    assert.ok(reached.length > 0, "the change reached the control plane");
    // On the grant's own session (its own workspace), exactly as with no context: a group asker's grant clears only there.
    assert.ok(reached.every((entry) => entry.expectedWorkspaceId === "ws_egress_team"), JSON.stringify(reached.map((entry) => entry.expectedWorkspaceId)));
  } finally {
    world.restore();
  }
});

test("an own-account tool naming its own account runs on the connection's own store; anything else keeps what it named", () => {
  const session = { workspaceId: "w_team" };
  const store = { name: "connection" };
  const mine = { workspaceId: "w_mine", workspaceKind: "personal", role: "owner" };
  const team = { workspaceId: "w_other", workspaceKind: "shared", role: "owner" };
  const opened = { name: "opened" };
  assert.deepEqual(ownAccountRoute(true, { session, store, target: mine, targetStore: opened }), { target: session, targetStore: store });
  assert.deepEqual(ownAccountRoute(true, { session, store, target: team, targetStore: opened }), { target: team, targetStore: opened });
  assert.deepEqual(ownAccountRoute(false, { session, store, target: mine, targetStore: opened }), { target: mine, targetStore: opened });
});
