import assert from "node:assert/strict";
import { test } from "node:test";
import { needsAdmission, readDoors, referralSent } from "./staging-signup-channels.mjs";

test("an open sign-up admits the host at once; invite-only waits for staff", () => {
  assert.equal(needsAdmission({ status: "admitted" }), false);
  assert.equal(needsAdmission({ status: "joined", receipt: "r" }), true);
  assert.equal(needsAdmission({ status: "already" }), true);
});

const doors = [
  { role: "teammate", userId: "u1", expected: "invitation" },
  { role: "friend", userId: "u2", expected: "referral" },
];
const table = ['{"userId":"u1","channel":"invitation"}', '{"userId":"u2","channel":"referral"}'].join("\n");

test("each door on its channel in the table and the export reads clean", () => {
  const exported = { signups: [{ userId: "u1", channel: "invitation" }, { userId: "u2", channel: "referral" }] };
  assert.deepEqual(readDoors(table, exported, doors).wrong, []);
});

test("a door wrong in the export, or missing from it, is named", () => {
  const exported = { signups: [{ userId: "u1", channel: "invite" }] };
  const { lines, wrong } = readDoors(table, exported, doors);
  assert.deepEqual(wrong, ["teammate", "friend"]);
  assert.equal(lines[0], "teammate: table invitation, export invite (expected invitation)");
});

test("with sign-up open a referral answers already and is not walked", () => {
  assert.equal(referralSent({ status: "sent" }), true);
  assert.equal(referralSent({ status: "already" }), false);
});
