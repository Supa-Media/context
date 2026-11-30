/**
 * What a group chat that includes people without accounts (guest mode, the
 * owner, 2026-10-25) is held to by the gateway's own rules: view-only rows
 * (`src/store/readOnlyRows.js`), vault keys given to the chat's group
 * (`src/vault/access.js`) and who receives the chat's live keystrokes
 * (`src/live/relayAuthorization.js`, `src/privacy/engine.js`).
 *
 * Sabotage record (2026-10-25), each fails a test here:
 *  - `readOnlyAt` answering false: "the nearest setting decides what is
 *    view-only, without case";
 *  - `actorAccessOf` reading the whole workspace as the chat: "a guest chat
 *    uses a vault key only when it is given to the chat's group";
 *  - `recipientMaySee` skipping the chat's narrowing: "a guest chat's live
 *    keystrokes reach only readers who see everything".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { readOnlyAt } from "../src/store/readOnlyRows.js";
import { actorAccessOf } from "../src/vault/access.js";
import { recipientMaySee } from "../src/live/relayAuthorization.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";

const WORDS = "chair-blast-tiger";
const FOLDER = `tex/chats/${WORDS}`;
const GROUP = `egress-team-${WORDS}`;

test("the nearest setting decides what is view-only, without case", () => {
  const held = {
    folders: [{ prefix: "trip", visibility: "team" }, { prefix: "trip/mine", visibility: "team" }],
    notes: [{ path: "trip/packing.md", visibility: "team" }, { path: "trip/mine/locked.md", visibility: "team" }],
    readOnly: { folders: ["trip"], notes: ["trip/mine/locked.md"] },
  };
  assert.equal(readOnlyAt(held, "trip/flights.md"), true);
  assert.equal(readOnlyAt(held, "Trip/Flights.md"), true);
  assert.equal(readOnlyAt(held, "trip/packing.md"), false);
  assert.equal(readOnlyAt(held, "trip/mine/new.md"), false);
  assert.equal(readOnlyAt(held, "trip/mine/locked.md"), true);
  assert.equal(readOnlyAt({ folders: held.folders, notes: held.notes }, "trip/flights.md"), false, "nobody else has view-only rows");
});

test("a guest chat uses a vault key only when it is given to the chat's group", () => {
  const actor = { clientId: "context_texts_group", userId: "user_egress", groups: [`@${GROUP}`, "@#reads-as-chat"] };
  assert.equal(actorAccessOf({ createdBy: "user_bo", shares: [{ to: "*", level: "see" }] }, actor), null, "the whole workspace isn't the chat");
  assert.equal(actorAccessOf({ createdBy: "user_egress", shares: [] }, actor), null, "nor the binder's own");
  assert.equal(actorAccessOf({ createdBy: "user_bo", shares: [{ to: `@${GROUP}`, level: "see" }] }, actor), "use", "used, never seen");
  const ordinary = { clientId: "context_texts_group", userId: "user_egress", groups: [] };
  assert.equal(actorAccessOf({ createdBy: "user_bo", shares: [{ to: "*", level: "use" }] }, ordinary), "use", "an ordinary chat as before");
});

test("a guest chat's live keystrokes reach only readers who see everything", () => {
  const privacy = { rules: [{ prefix: FOLDER, vis: "team" }], overrides: new PrivacyOverrides() };
  const chatSender = { grantedGroups: new Set([`@${GROUP}`, "@#reads-as-chat"]) };
  const member = { scopes: ["context:read"], scope: "team", grantedGroups: new Set() };
  const owner = { scopes: ["context:read", "context:private"], scope: "private", grantedGroups: new Set() };
  const path = `${FOLDER}/plan.md`;
  assert.equal(recipientMaySee(chatSender, member, path, privacy), false, "the chat's rules say team, but they are the chat's alone");
  assert.equal(recipientMaySee(chatSender, owner, path, privacy), true);
  assert.equal(recipientMaySee({ grantedGroups: new Set() }, member, path, privacy), true, "anyone else's update as before");
});
