/**
 * `tex_lab_ledger` (`src/tools/texLabLedger.js`): the Lab in Tex's Worker reads a chat's history through Context's
 * door, read only, and only for a chat the Lab page shows its developer. Proves: only `read` runs; the owner is exactly
 * `{ person }` or `{ chat }` and the chat is that owner's own; the control plane is asked on the session's own token
 * before anything is opened, and an owner it does not say yes to is never opened, a failed ask included; a model's
 * tool call never reaches it; in-process (no door) it refuses.
 *
 * Every value here is obviously fake. This repository is public.
 *
 * ## Sabotage record (temporary local edits, reverted, 2026-11-30)
 *
 * 1. The `texLabReach` check skipped: "an owner the control plane does not say yes to is never opened" fails.
 * 2. `LAB_LEDGER_OPS` holding "append": "only read runs" fails.
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { callTexAction, callToolForSession } from "../src/tools/session.js";
import { texLabLedgerAction, TEX_LAB_LEDGER_ACTION } from "../src/tools/texLabLedger.js";
import { createTexDevMethods } from "../src/controlPlane/texDev.js";

const TOKEN = "cat_fake_developer_token_0000000000";
const MINE = { person: "ws_mine" };
const SHARED = { person: "ws_shared" };
const GROUP = { chat: "a".repeat(64) };
const STRANGER = { person: "ws_stranger" };
const session = { workspaceId: "ws_mine", actorUserId: "u_dev", actorClientId: "claude_code_fake", accessToken: TOKEN, scope: "private", scopes: [] };

/** A door whose control plane says yes to `allowed` owners on TOKEN, and whose ledgers record what was opened. */
function door({ allowed = [MINE, SHARED, GROUP], reach = null } = {}) {
  const asked = [];
  const opened = [];
  const writes = [];
  const key = (o) => JSON.stringify(o);
  const yes = new Set(allowed.map(key));
  return {
    asked,
    opened,
    writes,
    controlPlane: {
      async texLabReach(token, owner, said, shares) {
        asked.push({ token, owner, ...(said !== undefined ? { said } : {}), ...(shares !== undefined ? { shares } : {}) });
        if (reach) return reach(token, owner);
        return token === TOKEN && yes.has(key(owner));
      },
    },
    ledgerOf(owner) {
      opened.push(owner);
      return {
        async read(chat, options) {
          return { entries: [{ kind: "text", seq: 1, at: 1, text: `history of ${key(owner)} in ${chat}` }], options: options ?? null };
        },
        async append(chat, entries) {
          writes.push({ chat, entries });
        },
      };
    },
  };
}

const read = (owner, chat, extra = {}) => ({ op: "read", owner, chat, ...extra });

test("reads the developer's own 1:1, a shared chat and a group chat the Lab shows them, asked on their own token", async () => {
  const d = door();
  for (const [owner, chat] of [[MINE, "texts"], [SHARED, "texts"], [GROUP, GROUP.chat]]) {
    const result = await texLabLedgerAction(read(owner, chat, { options: { limit: 5 } }), session, d);
    assert.equal(result.isError, undefined);
    assert.equal(result.structuredContent.value.entries.length, 1);
    assert.match(result.structuredContent.value.entries[0].text, new RegExp(chat));
    assert.deepEqual(result.structuredContent.value.options, { limit: 5 });
    // Every answer survives a JSON trip whole.
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  }
  assert.deepEqual(d.asked.map((a) => a.token), [TOKEN, TOKEN, TOKEN]);
  assert.deepEqual(d.opened, [MINE, SHARED, GROUP]);
});

test("an owner the control plane does not say yes to is never opened, a failed ask and another token included", async () => {
  const d = door();
  const refused = await texLabLedgerAction(read(STRANGER, "texts"), session, d);
  assert.equal(refused.isError, true);
  assert.deepEqual(d.opened, []);
  const other = await texLabLedgerAction(read(MINE, "texts"), { ...session, accessToken: "cat_fake_someone_else_000000000" }, d);
  assert.equal(other.isError, true);
  // Only `true` is a yes: anything else the control plane's method answers is the same refusal.
  const vague = door({ reach: async () => "ok" });
  const notTrue = await texLabLedgerAction(read(MINE, "texts"), session, vague);
  assert.equal(notTrue.isError, true);
  assert.equal(refused.content[0].text, other.content[0].text);
  assert.equal(refused.content[0].text, notTrue.content[0].text);
  assert.deepEqual(d.opened, []);
  assert.deepEqual(vague.opened, []);
});

test("the control plane's reach is a yes only for its ok, asked on the token with the owner alone", async () => {
  const sent = [];
  const methods = (answer) =>
    createTexDevMethods({
      post: async (path, body) => {
        sent.push({ path, body });
        if (answer instanceof Error) throw answer;
        return answer;
      },
    });
  assert.equal(await methods({ status: "ok" }).texLabReach(TOKEN, SHARED), true);
  assert.deepEqual(sent[0], { path: "/gateway/tex/lab-reach", body: { accessToken: TOKEN, owner: SHARED } });
  assert.equal(await methods({ status: "refused" }).texLabReach(TOKEN, SHARED), false);
  assert.equal(await methods(null).texLabReach(TOKEN, SHARED), false);
  assert.equal(await methods(new Error("down")).texLabReach(TOKEN, SHARED), false);
  // Tex's own yeses go along when it sends them, and only a list does.
  const said = [{ userId: "u1", sharedAt: 2 }];
  await methods({ status: "ok" }).texLabReach(TOKEN, SHARED, said);
  assert.deepEqual(sent.at(-1), { path: "/gateway/tex/lab-reach", body: { accessToken: TOKEN, owner: SHARED, said } });
  await methods({ status: "ok" }).texLabReach(TOKEN, SHARED, "u1");
  assert.deepEqual(sent.at(-1), { path: "/gateway/tex/lab-reach", body: { accessToken: TOKEN, owner: SHARED } });
});

test("Tex's own yeses are passed on to the reach check, and anything but a list is refused before it", async () => {
  const d = door();
  const said = [{ userId: "u1", sharedAt: 2 }];
  const result = await texLabLedgerAction(read(SHARED, "texts", { said }), { accessToken: TOKEN }, d);
  assert.equal(result.isError, undefined);
  assert.deepEqual(d.asked, [{ token: TOKEN, owner: SHARED, said }]);
  const bad = door();
  assert.equal((await texLabLedgerAction(read(SHARED, "texts", { said: "u1" }), { accessToken: TOKEN }, bad)).isError, true);
  assert.deepEqual(bad.asked, []);
});

test("Tex's live dev shares are passed on to the reach check, and anything but a list is refused before it", async () => {
  const d = door();
  const shares = [{ key: "u:u1", sharedAt: 2, until: 3 }];
  const result = await texLabLedgerAction(read(SHARED, "texts", { shares }), { accessToken: TOKEN }, d);
  assert.equal(result.isError, undefined);
  assert.deepEqual(d.asked, [{ token: TOKEN, owner: SHARED, shares }]);
  const bad = door();
  assert.equal((await texLabLedgerAction(read(SHARED, "texts", { shares: "u1" }), { accessToken: TOKEN }, bad)).isError, true);
  assert.deepEqual(bad.asked, []);
});

test("only read runs: no other op reaches a ledger", async () => {
  const d = door();
  for (const op of ["append", "prepend", "keep_rounds", "forget_rounds", "keep_warm", "wipe", "chats", "read_many", "__proto__", undefined]) {
    const result = await texLabLedgerAction({ op, owner: MINE, chat: "texts", entries: [{ kind: "text" }] }, session, d);
    assert.equal(result.isError, true, String(op));
  }
  assert.deepEqual(d.asked, []);
  assert.deepEqual(d.opened, []);
  assert.deepEqual(d.writes, []);
});

test("the owner is exactly one bounded id, and the chat is that owner's own", async () => {
  const d = door();
  for (const owner of [null, {}, "ws_mine", [MINE], { person: "ws_mine", chat: GROUP.chat }, { person: "../x" }, { chat: "not-a-group" }, { workspace: "ws_mine" }]) {
    assert.equal((await texLabLedgerAction(read(owner, "texts"), session, d)).isError, true, JSON.stringify(owner));
  }
  // One owner's object under another chat's name: a person's under a group's key, a group's under the 1:1's.
  assert.equal((await texLabLedgerAction(read(SHARED, GROUP.chat), session, d)).isError, true);
  assert.equal((await texLabLedgerAction(read(GROUP, "texts"), session, d)).isError, true);
  assert.equal((await texLabLedgerAction(read(MINE, "texts", { options: "all" }), session, d)).isError, true);
  assert.deepEqual(d.asked, []);
  assert.deepEqual(d.opened, []);
});

test("in-process, with no door, it refuses; and a model's tool call never reaches it", async () => {
  assert.equal((await texLabLedgerAction(read(MINE, "texts"), session)).isError, true);
  assert.equal((await texLabLedgerAction(read(MINE, "texts"), session, { controlPlane: door().controlPlane })).isError, true);
  const d = door();
  const viaDoor = await callTexAction({ name: TEX_LAB_LEDGER_ACTION, arguments: read(SHARED, "texts") }, null, session, d);
  assert.equal(viaDoor.isError, undefined);
  const viaModel = await callToolForSession({ name: TEX_LAB_LEDGER_ACTION, arguments: read(SHARED, "texts") }, null, session);
  assert.equal(viaModel.isError, true);
  assert.deepEqual(d.opened, [SHARED]);
});
