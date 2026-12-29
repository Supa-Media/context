import { test } from "node:test";
import assert from "node:assert/strict";
import { gateway, objectOf, cardText, WS } from "./texBotsWorld.mjs";
import { serveTexBotMessage } from "../src/botRunner/texBots.js";

async function setup({ staff = true, card = {}, tex, userId = "u_nora", noteId, lines } = {}) {
  const g = gateway({ card: { home: "bots", ...card }, tex });
  const resolve = g.deps.resolve;
  g.deps.resolve = async token => ({ ...await resolve(token), workspaces: staff ? [{ slug: "context-lc", role: "editor" }] : [] });
  const gate = { fetch: (url, init) => serveTexBotMessage(new Request(url, init), g.env, g.deps) };
  const { store, botId } = await objectOf(WS, { env: { TEX_BOT_GATE: gate } });
  g.deps.readNote = async () => ({ opened: { noteId: noteId ?? botId, text: cardText(lines) } });
  const notice = { ticket: crypto.randomUUID(), thread: { storeId: WS, id: crypto.randomUUID() }, requestId: crypto.randomUUID() };
  const send = (fields = {}) => store.notifyThread({ bot: "ledger", botId, userId, ...notice, ...fields });
  return { ...g, send, notice };
}

test("private notice hands only validated references to Tex without a generic retry", async () => {
  const { send, notice, seen } = await setup();
  assert.equal(await send(), true);
  const [call] = seen.told;
  assert.deepEqual(call.message, { type: "thread_notice" });
  assert.deepEqual(call.threadNotice, notice);
  assert.equal(call.originId, notice.ticket);
  assert.equal(seen.kept.size, 0);
  assert.equal(seen.ended.length, 0);
  assert.equal(await send({ thread: { storeId: WS, id: crypto.randomUUID() + ":t_launch" } }), true);
});

test("private notices reject revoked, paused, reassigned and non-worker targets without fallback", async () => {
  for (const settings of [{ staff: false }, { userId: "someone_else" }, { noteId: crypto.randomUUID() },
    { card: { owner: "@other" } }, { lines: { paused: "true" } }, { lines: { belongs_to: '"@other"' } },
    { lines: { harness: "codex", runs_on: "computer" } }, { lines: { system: "runner" } }]) {
    const { send, seen, live } = await setup(settings);
    assert.equal(await send(), false, JSON.stringify(settings));
    assert.equal(seen.told.length, 0);
    assert.equal(live.size, 0);
  }
});

test("invalid references, failure and refusal never count as success", async () => {
  for (const tex of [async () => ({ taken: false }), async () => { throw new Error("lost"); }]) {
    const { send, seen, live, notice } = await setup({ tex });
    for (const fields of [{ thread: { ...notice.thread, storeId: "other" } }, { ticket: "text" }, { botId: "other" }]) assert.equal(await send(fields), false);
    assert.equal(seen.told.length, 0);
    assert.equal(await send(), false);
    assert.equal(seen.told.length, 1);
    assert.equal(live.size, 0);
    assert.equal(seen.kept.size, 0);
  }
});
