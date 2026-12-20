// SUPA-267 decision 1 (Seyi, 2026-12-20): a person's waking line may start a run past the daily cap, bounded at 30 a
// day per bot by the gate; the runner carries the person flag, wakes a paused bot for it, and counts those runs.
import test from "node:test";
import assert from "node:assert/strict";
import { askOf } from "../src/asks.js";
import { PAUSED_RECHECK_MS, freshLedger, nextAlarm, urgentAsk } from "../src/ledger.js";

const deliver = (item, urgent = true) => JSON.stringify({ workspaceId: "w1", bot: "finance", owner: "@nora", botName: "Finance", item, urgent });

test("the person flag travels only on an urgent, unified item", () => {
  const good = { type: "mail", note: "a.md", unified: "1", urgency: "urgent", human: "1" };
  assert.equal(askOf("/deliver", deliver(good)).item.human, "1");
  assert.equal(askOf("/deliver", deliver({ ...good, urgency: undefined }, false)), null);
  assert.equal(askOf("/deliver", deliver({ ...good, unified: undefined })), null);
  assert.equal(askOf("/deliver", deliver({ ...good, human: "yes" })), null);
});

test("a paused bot starts now only for a person's waking line", () => {
  const now = 1_000_000;
  assert.equal(nextAlarm({ now, urgent: true, human: true, current: null, state: "paused" }), now);
  assert.equal(nextAlarm({ now, urgent: true, current: null, state: "paused" }), now + PAUSED_RECHECK_MS, "a bot's urgent escalation stays paused");
  assert.equal(nextAlarm({ now, urgent: false, human: true, current: null, state: "paused" }), now + PAUSED_RECHECK_MS);
  assert.equal(nextAlarm({ now, urgent: true, human: true, current: 5, state: "running" }), 5, "a running bot takes it at its next step");
});

test("a start asks past the cap only with a queued person line, and sends today's count", () => {
  const ledger = { ...freshLedger("2026-12-20"), urgentExtra: 7 };
  assert.deepEqual(urgentAsk([{ type: "mail", human: "1", urgency: "urgent" }], ledger), { urgentHuman: true, urgentExtra: 7 });
  assert.deepEqual(urgentAsk([{ type: "mail", urgency: "urgent" }], ledger), {});
  assert.deepEqual(urgentAsk([{ type: "mail", human: "1" }], ledger), {});
  assert.equal(freshLedger("2026-12-21").urgentExtra, 0, "the count starts again each day");
});
