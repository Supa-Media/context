import assert from "node:assert/strict";
import test from "node:test";
import { stageMailWake } from "../src/tools/notes/urgentMail.js";

const bound = { bot: "lead" };
const path = "area/mail/build.md";
const at = "2026-12-10T00:00:00.000Z";
const entry = { from: "lead", mailKind: "ask", to: "build" };
const urgent = { urgent: true, reason: "outage" };
function fixture(reply = { ok: true }) {
  const staged = [];
  const store = { actor: { grantId: "login-1" }, objectMail: { urgent: async (path, fields) => {
    staged.push({ path, ...fields });
    return reply;
  } } };
  return { staged, call: (opts = {}) => stageMailWake(store, { path, at, entry, request: urgent, events: [], speakingBot: bound, ...opts }) };
}

test("only the speaking bot can escalate a directed ask and client provenance is ignored", async () => {
  const { call, staged } = fixture();
  for (const bad of [{ speakingBot: null }, { speakingBot: { bot: "other" } }, { entry: { ...entry, to: "everyone" } }, { entry: { ...entry, mailKind: "note" } }, { request: { urgent: true, reason: " " } }]) {
    assert.ok((await call(bad)).warning);
  }
  assert.deepEqual(staged, []);
  await call({ request: { ...urgent, sender: "admin", human: true, grantId: "other" } });
  assert.deepEqual(staged, [{ path, sender: "lead", to: "build", at, reason: "outage", grantId: "login-1" }]);
});

test("inherit the root thread on replies, allow explicit cross-note parents, warn on rejected escalations", async () => {
  const { call, staged } = fixture({ ok: false, reason: "limit" });
  await call({ request: {}, entry: { ...entry, replyTo: at }, events: [{ at, thread: "t_1234" }] });
  assert.deepEqual(staged[0].urgentFrom, { note: path, thread: "t_1234" });
  const urgentFrom = { note: "other.md", thread: "t_5678" };
  assert.match((await call({ request: { urgentFrom } })).warning, /limit/);
  assert.deepEqual(staged[1].urgentFrom, urgentFrom);
  await call({ request: {} });
  assert.equal(staged.length, 2);
});
