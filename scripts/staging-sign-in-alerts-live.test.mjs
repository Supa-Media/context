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
