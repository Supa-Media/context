// What a bot that just joined a note's mail is handed (`src/workspaceStore/mailRedeliver.js`, Hermes t_yrxi,
// 2026-12-09): the lines named to it there, newest per thread, not ones it or a close already answered. Fake values only.
// Sabotage: drop the `answered` filter in `owedTo` → "an answered or closed thread is not owed" fails.
import test from "node:test";
import assert from "node:assert/strict";
import { membersOf, owedTo } from "../src/workspaceStore/mailRedeliver.js";

const line = (from, to, thread, extra = {}) => ({ kind: "mail", from, to, thread, at: "2026-12-09T15:00:00.000Z", mailKind: "ask", ...extra });

test("an answered or closed thread is not owed; the newest line per open thread is", () => {
  const events = [
    line("ada", "kbot", "t_a1"),
    line("ada", "kbot", "t_a1", { mailKind: "note" }),
    line("ada", "kbot", "t_b2"),
    line("kbot", "ada", "t_b2"),
    line("ada", "kbot", "t_c3"),
    line("ada", null, "t_c3", { mailKind: "close" }),
    line("ada", "worker", "t_d4"),
  ];
  const owed = owedTo(events, "kbot");
  assert.deepEqual(owed.map((each) => [each.thread, each.mailKind]), [["t_a1", "note"]]);
  assert.deepEqual(owedTo(events, "kbot", 1).map((each) => each.thread), ["t_a1"], "only lines before the join");
});

test("members are names whose last word in the note is not a leave", () => {
  const events = [
    { kind: "joined", from: "kbot" },
    { kind: "joined", from: "worker" },
    line("ada", "kbot", "t_a1"),
    { kind: "left", from: "worker" },
  ];
  assert.deepEqual(membersOf(events).sort(), ["ada", "kbot"]);
});
