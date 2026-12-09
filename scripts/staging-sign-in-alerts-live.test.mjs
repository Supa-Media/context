import assert from "node:assert/strict";
import { test } from "node:test";
import { ALERT_SUBJECT, codeIn, mailTo, runAddress } from "./staging-sign-in-alerts-live.mjs";

test("codeIn takes the newest six-digit code from Tex after the mark", () => {
  const messages = [
    { id: 1, dir: "in", text: "111111 is your Context code." },
    { id: 2, dir: "out", text: "222222" },
    { id: 3, dir: "in", text: "Your Context code is 333333. It expires in 10 minutes." },
    { id: 4, dir: "in", text: "Anything else?" },
  ];
  assert.equal(codeIn(messages, 1), "333333");
  assert.equal(codeIn(messages, 3), null);
  assert.equal(codeIn([{ id: 5, dir: "in", text: "call 2125550190" }], 0), null);
});

test("mailTo counts only alerts addressed to this run's address", () => {
  const messages = [
    { to: ["Box+ctx-signin-alerts-ab12@example.test"], subject: "New sign-in to your Context" },
    { to: ["box+ctx-signin-alerts-ffff@example.test"], subject: "New sign-in to your Context" },
    { to: "box+ctx-signin-alerts-ab12@example.test", subject: "123456 is your Context code" },
  ];
  assert.equal(mailTo(messages, "box+ctx-signin-alerts-ab12@example.test", ALERT_SUBJECT).length, 1);
});

test("runAddress tags the shared inbox", () => {
  assert.equal(runAddress("box@example.test", "ab12"), "box+ctx-signin-alerts-ab12@example.test");
});

// Sabotage record (Bug Basher, 2026-12-09, temporary edits, reverted): dropping the fictional-number check in
// `phoneLinkRow` fails "only a fictional number is linked"; `userIdOfToken` keeping the session half fails
// "the account id is the token's sub before the bar".
test("the account id is the token's sub before the bar, and a non-token names none", async () => {
  const { userIdOfToken } = await import("./staging-sign-in-alerts-live.mjs");
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = `${part({ alg: "none" })}.${part({ sub: "k17fakeuserid000000|k57fakesession00000" })}.sig`;
  assert.equal(userIdOfToken(token), "k17fakeuserid000000");
  assert.throws(() => userIdOfToken("not-a-token"), /names no account/);
});

test("only a fictional number is linked, with the row a texted code makes", async () => {
  const { phoneLinkRow, linkOnStaging } = await import("./staging-sign-in-alerts-live.mjs");
  assert.deepEqual(phoneLinkRow("k17fakeuserid000000", "+12125550190", 5), { userId: "k17fakeuserid000000", phone: "+12125550190", linkedAt: 5, via: "text" });
  assert.throws(() => phoneLinkRow("k17fakeuserid000000", "+12125551234"), /fictional/);
  const calls = [];
  linkOnStaging({}, phoneLinkRow("k17fakeuserid000000", "+12125550190", 5), (args) => calls.push(args));
  assert.deepEqual(calls[0].slice(0, 7), ["import", "--table", "phoneLinks", "--append", "--yes", "--format", "jsonLines"]);
  assert.ok(!calls[0].includes("--prod"), "staging's deploy key picks the deployment");
});
