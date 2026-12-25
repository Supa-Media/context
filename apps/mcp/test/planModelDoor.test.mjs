/**
 * Tex's cloud asking for a person's own plan (`src/http/planModelDoor.js`, SUPA-367): always "none". A login saved in an
 * environment is for its owner's own computer. The attack is the request that used to work: the right person, the right
 * environment, a saved login, asked through the real door. Synthetic sign-in; nothing outside is reached.
 *
 * Sabotage record (2026-12-25, temporary local edits, reverted): a door that answers "used" fails "the right person with
 * a saved login"; `mayAsk` always true fails "only a person's texting grant and a bot's own run may ask at all".
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { saveEnvironmentClaude } from "../src/botRunner/environmentSignIns.js";
import { servePlanModel } from "../src/http/planModelDoor.js";
import { serveTexMcp } from "../src/http/texMcpDoor.js";
import planModel from "../../../packages/shared/src/texContract/planModel.cjs";
import { card, runOf, sessionOf, world } from "./texBotWorld.mjs";

const { PLAN_HEADER, PLAN_MODEL_PATH, PLAN_WHYS } = planModel;
const LOGIN = `sk-ant-oat01-first-${"b".repeat(40)}`;

test("the right person with a saved login, and their bot, are told none, and nothing is sent anywhere", async (t) => {
  const w = await world({ notes: { "tex/about.md": "---\nharness: claude-code\nruns_on: cloudflare\nenvironment: web\n---\n", "bots/nora/environments/web.md": "---\nnetwork: allowlist\nhosts: [registry.npmjs.org]\n---\n", "bots/nora/ledger/about.md": card({ environment: "web" }) } });
  w.as(sessionOf());
  assert.equal((await saveEnvironmentClaude(w.store, "web", LOGIN)).ok, true);
  w.store.get = () => assert.fail("no note and no vault is read");
  t.mock.method(globalThis, "fetch", async () => assert.fail("nothing is sent on"));
  for (const session of [sessionOf(), runOf("ledger")]) {
    const answer = servePlanModel(session);
    assert.deepEqual([answer.status, answer.headers.get(PLAN_HEADER), await answer.text()], [409, "none", '{"error":"no_plan","why":"off"}']);
  }
});

test("only a person's texting grant and a bot's own run may ask at all", () => {
  const refused = [
    sessionOf({ actorClientId: "context_texts_group", texChatId: "chat1" }),
    sessionOf({ texChatId: "chat1" }),
    sessionOf({ helper: { name: "Helper" } }),
    sessionOf({ actorClientId: "context_routines" }),
    sessionOf({ actorClientId: "context_console" }),
    sessionOf({ actorClientId: "mcp_some_client" }),
    runOf("ledger", { helper: { name: "Helper" } }),
    sessionOf({ scopes: ["context:read"] }),
  ];
  for (const session of refused) assert.equal(servePlanModel(session).status, 403, session.actorClientId);
});

test("the door asks for a grant first, and its why is in the contract", async () => {
  const bare = await serveTexMcp(new Request(`https://context-mcp.binding${PLAN_MODEL_PATH}?path=/v1/messages`, { method: "POST", body: "{}" }), {}, null);
  assert.equal(bare.status, 401);
  assert.equal((await serveTexMcp(new Request(`https://context-mcp.binding${PLAN_MODEL_PATH}`), {}, null)).status, 405);
  assert.ok(PLAN_WHYS.includes("off"));
});
