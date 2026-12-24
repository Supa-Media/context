/**
 * `POST /files/position-mail` (`src/http/positionMailRoute.js`): the office's bot panel mails a bot's seat, the position,
 * rather than the bot (Dev2, 2026-12-16: "send mail either a bots position or directly to the bot, but position first").
 * It runs the same `write mail` an agent uses (`tools/notes/mailPosition.js`), as the reader's own seat.
 *
 * ## Sabotage record
 *
 * Dropping the client check fails "an AI client is refused". Dropping the workspace check fails "another workspace's id
 * is refused before anything is sent". Sending to the bot instead of `role:` fails "the line goes to the seat's
 * conversation, as the reader's seat". Dropping the first-seat pick fails "a reader with several seats writes as the first".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { POSITION_MAIL_PATH, handlePositionMail } from "../src/http/positionMailRoute.js";
import { APP_ROUTES } from "../src/http/appRoutes.js";
import { MAIL_ROWS_ON } from "./mailRowsWorld.mjs";

const session = (over = {}) => ({ actorClientId: "context_console", workspaceId: "ws-a", actorUserId: "u1", scope: "team", role: "member", ...over });
const post = (body) => new Request(`https://mcp.example.com/@acme${POSITION_MAIL_PATH}`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });

function deps(acts = { ok: true, position: "pos-1", to: "pos-4" }, result = { content: [{ type: "text", text: "mail: sent" }] }) {
  const sent = [];
  const asked = [];
  const store = { objectBots: { position: async (kind, args) => (asked.push([kind, args]), typeof acts === "function" ? acts(args) : acts) } };
  return {
    sent,
    asked,
    store,
    with: { privacy: async () => ({ rules: [], overrides: [] }), send: async (_store, _scope, _rules, _overrides, args) => (sent.push(args), result) },
  };
}

test("the line goes to the seat's conversation, as the reader's seat", async () => {
  const d = deps();
  const response = await handlePositionMail(post({ workspaceId: "ws-a", to: "pos-4", text: "Can you check the build?" }), d.store, session(), POSITION_MAIL_PATH, {}, d.with);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, path: "inbox/mail/direct/pos-1--pos-4.md", from: "pos-1" });
  assert.deepEqual(d.sent, [{ path: "inbox/mail/direct", mail: { to: "role:pos-4", text: "Can you check the build?", position: "pos-1" } }]);
  assert.equal(APP_ROUTES.get(POSITION_MAIL_PATH), handlePositionMail);
  // The seat is the session's own person's: the account the grant was made for.
  assert.deepEqual(d.asked[0], ["acts", { by: "u1", as: null, to: "pos-4", human: true }]);
});

test("a reader with several seats writes as the first", async () => {
  const d = deps((args) => (args.as ? { ok: true, position: args.as, to: "pos-4" } : { ok: false, error: "which", positions: ["pos-2", "pos-9"] }));
  const response = await handlePositionMail(post({ workspaceId: "ws-a", to: "pos-4", text: "Hello" }), d.store, session(), POSITION_MAIL_PATH, {}, d.with);
  assert.deepEqual(await response.json(), { ok: true, path: "inbox/mail/direct/pos-2--pos-4.md", from: "pos-2" });
  assert.equal(d.sent[0].mail.position, "pos-2");
});

test("with new Agent Mail on, the panel's line is given a subject: the one passed, or its own first words", async () => {
  const d = deps();
  d.store.env = MAIL_ROWS_ON;
  const mail = async (body) => {
    await handlePositionMail(post({ workspaceId: "ws-a", to: "pos-4", ...body }), d.store, session(), POSITION_MAIL_PATH, {}, d.with);
    return d.sent.at(-1).mail;
  };
  assert.deepEqual(await mail({ text: "Can you check [the build]?\nIt is red." }), { to: "role:pos-4", text: "Can you check [the build]?\nIt is red.", position: "pos-1", topic: "Can you check the build?", standing: true });
  assert.deepEqual(await mail({ text: "It is red.", topic: "The build" }), { to: "role:pos-4", text: "It is red.", position: "pos-1", topic: "The build" });
  const bad = await handlePositionMail(post({ workspaceId: "ws-a", to: "pos-4", text: "x", topic: 4 }), d.store, session(), POSITION_MAIL_PATH, {}, d.with);
  assert.equal(bad.status, 400);
});

test("a reader with no seat is told so, and nothing is sent", async () => {
  const d = deps({ ok: false, error: "access" });
  const response = await handlePositionMail(post({ workspaceId: "ws-a", to: "pos-4", text: "Hello" }), d.store, session(), POSITION_MAIL_PATH, {}, d.with);
  assert.equal(response.status, 403);
  assert.equal(d.sent.length, 0);
});

test("a refused write is passed back as refused", async () => {
  const d = deps(undefined, { isError: true, content: [{ type: "text", text: "refused: too many" }] });
  const response = await handlePositionMail(post({ workspaceId: "ws-a", to: "pos-4", text: "Hello" }), d.store, session(), POSITION_MAIL_PATH, {}, d.with);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "refused: too many" });
});

test("another workspace's id is refused before anything is sent", async () => {
  const d = deps();
  const response = await handlePositionMail(post({ workspaceId: "ws-b", to: "pos-4", text: "Hello" }), d.store, session(), POSITION_MAIL_PATH, {}, d.with);
  assert.equal(response.status, 409);
  assert.equal(d.sent.length + d.asked.length, 0);
});

test("an AI client is refused", async () => {
  const d = deps();
  const response = await handlePositionMail(post({ workspaceId: "ws-a", to: "pos-4", text: "Hello" }), d.store, session({ actorClientId: "some-ai" }), POSITION_MAIL_PATH, {}, d.with);
  assert.equal(response.status, 403);
  assert.equal(d.sent.length, 0);
});

test("a bad body is refused: no seat, a seat that is not pos-N, empty or long text", async () => {
  for (const body of [{ workspaceId: "ws-a", text: "x" }, { workspaceId: "ws-a", to: "billy", text: "x" }, { workspaceId: "ws-a", to: "pos-4", text: " " }, { workspaceId: "ws-a", to: "pos-4", text: "x".repeat(4001) }, "nope"]) {
    const d = deps();
    const response = await handlePositionMail(post(body), d.store, session(), POSITION_MAIL_PATH, {}, d.with);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(d.sent.length, 0);
  }
});
