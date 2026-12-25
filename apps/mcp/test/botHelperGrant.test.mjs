/**
 * A bot's helper is never the bot (SUPA-367, `src/botRunner/runClient.js`). Its grant is marked as a helper's when it is
 * minted, and every door that is the bot's own refuses it, by the paths Tex's Worker and the box send. Each refusal is set
 * beside the same call from the bot's own run, which passes, so a door that refused everybody would fail too.
 *
 * Sabotage record (2026-12-24, temporary local edits, reverted): letting `botOfClient` read the mark as the bot fails
 * every test here but the notes; dropping the refusal in `callTexAction` fails "no action of Tex's door".
 */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { runningBot } from "../src/tools/botLedger.js";
import { botOfClient, helperOfClient } from "../src/botRunner/runClient.js";
import { botOfRun, forgetPlaces } from "../src/botRunner/texBotCard.js";
import { helperAction } from "../src/botRunner/texBots.js";
import { servePlanModel } from "../src/http/planModelDoor.js";
import { callTexAction, callToolForSession } from "../src/tools/session.js";
import { texBotAction } from "../src/tools/texBot.js";
import { texBotBoxAction } from "../src/tools/texBotBox.js";
import { texLedgerAction } from "../src/tools/texLedger.js";
import { texModelAction } from "../src/tools/texModel.js";
import { texSessionAction } from "../src/tools/texSession.js";
import { bindBot } from "../src/mail/boundBot.js";
import { card, helperOf, logged, runOf, sessionOf, world } from "./texBotWorld.mjs";

const HASH = "c".repeat(64);
const RUN = `bx_${"a".repeat(32)}`;
beforeEach(forgetPlaces);

const onTex = () => world({ notes: { "bots/nora/ledger/about.md": card({ harness: "pi" }) } });
/** Everything a door could reach out to, each call kept. */
function outside() {
  const reached = [];
  const reach = (name, answer) => async (...args) => (reached.push([name, args]), answer);
  return {
    reached,
    env: { BOT_RUNNER: { fetch: async (url) => (reached.push(["box", url]), Response.json({ ok: true, runId: RUN })) } },
    controlPlane: {
      botRunGrant: reach("grant", { grant: null }),
      botRunEnd: reach("end", { status: "ended" }),
      startBuiltinTurn: reach("start", { allowed: true, remaining: 5 }),
      recordBuiltinUsage: reach("meter", true),
    },
  };
}
const ASKS = [
  ["tex_bot", { op: "settings", bot: "ledger" }],
  ["tex_bot", { op: "grant", bot: "ledger" }],
  ["tex_bot", { op: "end", bot: "ledger", grants: [HASH] }],
  ["tex_bot_box", { op: "assign", jobId: "job1", part: 1, brief: "Go on." }],
  ["tex_bot_box", { op: "deliver", runId: RUN, messageId: "m1", text: "Go on." }],
  ["tex_bot_box", { op: "status", runId: RUN }],
  ["tex_bot_box", { op: "cancel", runId: RUN }],
  ["tex_model", { purpose: "bot-run", op: "start" }],
  ["tex_model", { purpose: "texted-turn", op: "start" }],
  ["tex_bot_helper", { op: "started", helper: "t-3" }],
  ["tex_ledger", { op: "open" }],
  ["tex_ledger", { op: "read", chat: "texts" }],
  ["tex_session", {}],
];

test("the mark names the bot it helps, and is never read as the bot", () => {
  assert.deepEqual([botOfClient("context_bot_runner_ledger"), helperOfClient("context_bot_runner_ledger")], ["ledger", null]);
  assert.deepEqual([botOfClient("context_bot_runner_ledger.helper"), helperOfClient("context_bot_runner_ledger.helper")], [null, "ledger"]);
  for (const other of ["context_bot_runner_ledger.helper.helper", "context_bot_runner_.helper", "context_bot_runner_ledger.helper\n", "xcontext_bot_runner_ledger.helper", "context_texts", undefined, null, {}]) {
    assert.deepEqual([botOfClient(other), helperOfClient(other)], [null, null], String(other));
  }
  assert.deepEqual([botOfRun(runOf("ledger")), botOfRun(helperOf("ledger")), runningBot(helperOf("ledger"))], ["ledger", null, null]);
});

test("no action of Tex's door answers a helper, in a shared workspace or in its person's own", async () => {
  const w = await onTex();
  // In a shared workspace and in its person's own, where a call that is nobody's bot's could be read as theirs.
  for (const over of [{}, { workspaceKind: "shared" }]) {
    const session = helperOf("ledger", over);
    for (const [name, args] of ASKS) {
      const o = outside();
      const store = w.as(session);
      store.texLedger = () => (o.reached.push(["ledger"]), {});
      const result = await callTexAction({ name, arguments: args }, store, session, { env: o.env, controlPlane: o.controlPlane, token: session.accessToken });
      assert.deepEqual([result.isError, result.structuredContent, o.reached], [true, undefined, []], `${name} ${args.op ?? ""}`);
    }
  }
});

test("each of the bot's own doors refuses a helper by itself too, and answers the bot", async () => {
  const w = await onTex();
  const doors = {
    settings: (session, o) => texBotAction(w.as(session), session, { op: "settings", bot: "ledger" }, o),
    end: (session, o) => texBotAction(w.as(session), session, { op: "end", bot: "ledger", grants: [HASH] }, o),
    box: (session, o) => texBotBoxAction(w.as(session), session, { op: "status", runId: RUN }, o),
    model: (session, o) => texModelAction({ purpose: "bot-run", op: "start" }, session, { ...o, spend: { check: async () => ({ over: false, until: null }), add: async () => {} } }),
    session: (session, o) => texSessionAction(w.as(session), session, {}, o),
    started: (session, o) => helperAction({ op: "started", helper: "t-3" }, session, { env: o.env, token: session.accessToken }, { openWorkspace: () => ({ texHelper: async () => (o.reached.push(["row"]), { ok: true }) }) }),
  };
  for (const [name, ask] of Object.entries(doors)) {
    const bot = await logged(() => ask(runOf("ledger"), outside()));
    assert.notEqual(bot.answer.isError, true, `${name}: the bot itself`);
    const o = outside();
    const { answer } = await logged(() => ask(helperOf("ledger"), o));
    assert.deepEqual([answer.isError, o.reached], [true, []], `${name}: its helper`);
  }
  assert.equal(runningBot(runOf("ledger")), "ledger");
  assert.equal((await texLedgerAction(w.as(runOf("ledger")), { op: "open", group: "g" }, runOf("ledger"))).isError, true);
});

test("a helper can't spend its person's plan", async () => {
  const session = helperOf("ledger");
  assert.equal(servePlanModel(session).status, 403);
});

test("a helper still reads and writes notes as its bot does", async () => {
  const w = await world({ notes: { "projects/plan.md": "# Plan\n\nShip it.\n" } });
  w.store.actor = undefined;
  for (const session of [runOf("ledger"), helperOf("ledger")]) {
    const read = await callToolForSession({ name: "fetch", arguments: { id: "bots/nora/ledger/about.md" } }, w.as(session), session);
    assert.match(read.content.map((part) => part.text ?? "").join("\n"), /Keeps the books/, session.actorClientId);
  }
});

test("a bot's own turn on a computer reads its mail and answers it as the bot, on its marked grant alone", async () => {
  const note = "bots/nora/ledger/mail/nora.md";
  const w = await world({ notes: { "bots/nora/ledger/about.md": card({ harness: "claude-code", runs_on: "computer" }) } });
  // The bindings a workspace keeps, by grant: what `helperGrant` writes as the turn starts, and what signs a line.
  const bound = new Map();
  w.store.objectReading.client.mail = {
    bound: async ({ grantId }) => ({ served: true, bots: bound.get(grantId) ?? [] }),
    bind: async ({ grantId, bot, name }) => (bound.set(grantId, [{ bot, name }]), { served: true, ok: true }),
  };
  const tool = (session, name, args) => callToolForSession({ name, arguments: args }, w.as(session), session);
  const said = (result) => result.content.map((part) => part.text ?? "").join("\n");
  const nora = sessionOf({ grantId: "grant_app", actorClientId: "claude", scope: "team", scopes: ["context:read", "context:write"] });
  const asked = await tool(nora, "write", { action: "mail", path: note, args: { text: "What is the total?", topic: "Total", to: "ledger", used: 0 } });
  assert.notEqual(asked.isError, true, said(asked));

  const opened = /^- (\S+) agent .*What is the total/m.exec(await w.read(note))[1];
  const reply = { action: "mail", path: note, args: { as: "ledger", text: "It is 42.", reply_to: opened, used: 0 } };
  const turn = helperOf("ledger");
  // The mark alone signs nothing as the bot: that is the binding's work.
  await tool(helperOf("ledger", { grantId: "grant_unbound" }), "write", reply);
  assert.equal((await bindBot(w.as(turn), { bot: "ledger", name: "Ledger" })).ok, true);
  assert.match(said(await tool(turn, "fetch", { id: note })), /What is the total\?/);
  const answered = await tool(turn, "write", reply);
  assert.notEqual(answered.isError, true, said(answered));
  const signed = [...(await w.read(note)).matchAll(/^- \S+ (.+?) to everyone .*It is 42\.$/gm)].map((line) => line[1]);
  assert.deepEqual(signed, ["agent (agent)", "ledger (Ledger · @nora)"]);
});
