/**
 * A STAFF TAGGER IN A GROUP CHAT (Dev, 2026-12-21): a group chat's session is the room's, never the sender's, so Tex
 * learns its tagger is staff only from the control plane's `texTaggerStaff` (`apps/convex/.../controlPlane/session.ts`),
 * and only beside that tagger. It rides the door's `tex_session` facts (`turnSession.cjs`) to Tex's Worker.
 *
 * Sabotage: drop `texTaggerStaff` from `sessionPayload.js`, `session.js` or `turnSession.cjs` and the first test fails.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveSession } from "../src/session.js";
import { turnSessionFacts, turnSessionOf } from "../../../packages/shared/src/texContract/turnSession.cjs";

const TOKEN = `cat_group_staff_${"0".repeat(24)}`;

function controlPlane(extra) {
  return {
    async resolveSession() {
      return {
        grantId: "grant_group",
        clientId: "context_texts_group",
        actorUserId: "user_group",
        scopes: ["context:read"],
        defaultWorkspaceId: "ws_chat",
        workspaces: [{ workspaceId: "ws_chat", slug: "studio", role: "member", kind: "shared" }],
        texChatId: "a".repeat(64),
        ...extra,
      };
    },
  };
}

test("a staff tagger's group turn says so, all the way to Tex's rebuilt session", async () => {
  const session = await resolveSession(TOKEN, null, controlPlane({ texTaggerId: "user_ada", texTaggerStaff: true }));
  assert.equal(session.texTaggerStaff, true);
  const rebuilt = turnSessionOf(turnSessionFacts(session), TOKEN);
  assert.equal(rebuilt.session.texTaggerStaff, true);
});

test("never without a tagger, and never from anything but true", async () => {
  for (const extra of [{ texTaggerStaff: true }, { texTaggerId: "user_ada", texTaggerStaff: "yes" }, { texTaggerId: "user_ada" }]) {
    const session = await resolveSession(TOKEN, null, controlPlane(extra));
    assert.equal(session.texTaggerStaff, undefined, JSON.stringify(extra));
  }
});
