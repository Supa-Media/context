import test from "node:test";
import assert from "node:assert/strict";
import { TEAM_INBOX, codeMail, emailCodeMail, main } from "./sign-in-code.mjs";

const ENV = { PR: "3786", PERSONA: "alpha", RESEND_API_KEY: "re_test", CONVEX_DEPLOY_KEY: "preview:t:p|s" };

test("the code is mailed only to the team inbox, and never logged", async () => {
  const sent = [];
  const logs = [];
  const fetchImpl = async (url, init) => { sent.push([url, JSON.parse(init.body)]); return new Response("{}", { status: 200 }); };
  await main(ENV, { fetchImpl, find: async (_key, name) => (name === "pr3786" ? "happy-otter-1" : null), issue: (email, { deployment }) => { assert.equal(email, "alpha@supa.media"); assert.equal(deployment, "happy-otter-1"); return "123456"; }, log: (l) => logs.push(l) });
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], "https://api.resend.com/emails");
  assert.equal(sent[0][1].to, TEAM_INBOX);
  assert.match(sent[0][1].text, /123456/);
  assert.ok(!logs.join("\n").includes("123456"));
});

test("only a persona and a pull request number are accepted, and a missing preview is an error", async () => {
  const noop = { fetchImpl: async () => new Response("{}"), find: async () => "x", issue: () => "123456", log: () => {} };
  await assert.rejects(main({ ...ENV, PERSONA: "seyi" }, noop), /PERSONA/);
  await assert.rejects(main({ ...ENV, PR: "07" }, noop), /PR must/);
  await assert.rejects(main({ ...ENV, RESEND_API_KEY: "" }, noop), /RESEND_API_KEY/);
  await assert.rejects(main(ENV, { ...noop, find: async () => null }), /no preview deployment/);
  await assert.rejects(main(ENV, { ...noop, fetchImpl: async () => new Response("quotes alpha@supa.media", { status: 422 }) }), (e) => /HTTP 422/.test(e.message) && !e.message.includes("@"));
});

test("the mail links the preview's login page when the host is known", () => {
  const mail = codeMail({ pr: "7", persona: "beta", code: "654321", expiresAt: 0, routerHost: "context-router-pr7.example.workers.dev" });
  assert.match(mail.text, /https:\/\/context-router-pr7\.example\.workers\.dev\/login/);
  assert.match(mail.subject, /beta@supa\.media/);
});

test("the mail gives the order that keeps the mailed code alive: Continue first, then the workflow, no resend", () => {
  const text = codeMail({ pr: "7", persona: "beta", code: "654321", expiresAt: 0 }).text;
  const order = ["press Continue", "stay on the code box", "Run the workflow", "type this code"].map((step) => text.indexOf(step));
  assert.ok(order.every((i) => i >= 0), text);
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.match(text, /Do not press Resend code/);
  assert.doesNotMatch(text, /send me a code/);
});

test("the personas here are the seed's", async () => {
  const { PERSONAS } = await import("./sign-in-code.mjs");
  const seed = await import("./seed.mjs").catch(() => null);
  if (seed) assert.deepEqual(PERSONAS, seed.PERSONAS);
});

test("step email-code issues the \"Check it's you\" code, mails it to the team inbox only, and never logs it", async () => {
  const sent = [];
  const logs = [];
  const steps = [];
  const fetchImpl = async (url, init) => { sent.push(JSON.parse(init.body)); return new Response("{}", { status: 200 }); };
  await main({ ...ENV, STEP: "email-code" }, { fetchImpl, find: async () => "happy-otter-1", issue: (_email, _options, step) => { steps.push(step); return "424242"; }, log: (l) => logs.push(l) });
  assert.deepEqual(steps, ["email-code"]);
  assert.equal(sent[0].to, TEAM_INBOX);
  assert.match(sent[0].subject, /Check it's you/);
  assert.match(sent[0].text, /424242/);
  assert.ok(!logs.join("\n").includes("424242"));
  await assert.rejects(main({ ...ENV, STEP: "other" }, { fetchImpl, find: async () => "x", issue: () => "1", log: () => {} }), /STEP must/);
});

test("the \"Check it's you\" mail gives the order: Send first, then the workflow, then the code", () => {
  const text = emailCodeMail({ pr: "7", persona: "beta", code: "654321", expiresAt: 0 }).text;
  const order = ["press Send", "Run the workflow", "type this code"].map((step) => text.indexOf(step));
  assert.ok(order.every((i) => i >= 0), text);
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});
