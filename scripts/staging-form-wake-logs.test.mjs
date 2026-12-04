// The form-wake e2e's log reading (scripts/staging-form-wake-logs.mjs): only codes reach the public run page, and the
// verdict is on meaning. Sabotage: widen KEEP to a "path" key, or let `code` pass a value with a slash or a space,
// and the first test fails; make judge pass on outcome=not_taken, and the no_chat test fails.
import test from "node:test";
import assert from "node:assert/strict";
import { code, describe, judge, KEEP, pickLine, readService, show } from "./staging-form-wake-logs.mjs";

test("only the kept keys, and only values that look like codes, reach the page", () => {
  assert.deepEqual([...KEEP], ["event", "outcome", "rows", "batched", "reason", "why"]);
  const picked = pickLine({
    event: "form_rows_wake",
    outcome: "sent",
    rows: 1,
    batched: false,
    path: "forms/volunteers/volunteers.csv",
    workspaceId: "ws_person_1",
    value: "Fake Person",
    why: "+15555550123",
  });
  assert.deepEqual(picked, { event: "form_rows_wake", outcome: "sent", rows: "1", batched: "false", why: "other" });
  assert.equal(code("forms/a/a.csv"), "other");
  assert.equal(code("Fake Person"), "other");
  assert.equal(code("r12345678"), "other", "seven digits in a row is not a code");
  assert.equal(show("rows", "12; drop"), "other");
  assert.equal(show("outcome", 3), "other");
  assert.equal(pickLine({ message: "no event" }), null);
  assert.equal(describe(picked), "event=form_rows_wake outcome=sent rows=1 batched=false why=other");
});

const SUBMITTED = Date.parse("2026-12-04T15:00:00Z");
const at = (seconds) => SUBMITTED + seconds * 1000;
const line = (seconds, fields) => ({ at: at(seconds), picked: pickLine(fields) });
const quietGateway = (extra = []) => ({ total: 40, lines: [line(1, { event: "tool_call", outcome: "ok" }), ...extra] });
const sent = line(121, { event: "form_rows_wake", outcome: "sent", rows: 1, batched: false });
const queued = { total: 10, lines: [line(122, { event: "form_rows_in", outcome: "queued" })] };

test("one sent wake of one row and one queued receipt pass", () => {
  const verdict = judge({ gateway: quietGateway([sent]), agent: queued, submittedAt: SUBMITTED });
  assert.deepEqual(verdict.failures, []);
  assert.equal(verdict.ok, true);
});

test("Tex with no chat for the persona fails, saying so, and the gateway's own line is still judged", () => {
  const notTaken = line(121, { event: "form_rows_wake", outcome: "not_taken", rows: 1, batched: false });
  const verdict = judge({ gateway: quietGateway([notTaken]), agent: { total: 5, lines: [line(122, { event: "form_rows_in", outcome: "no_chat" })] }, submittedAt: SUBMITTED });
  assert.equal(verdict.ok, false);
  assert.ok(verdict.failures.some((failure) => /no chat for the persona/.test(failure)));
  assert.ok(verdict.failures.some((failure) => /not sent/.test(failure)));
});

test("a second wake (the sheet no form names), a wrong count, or an early wake fail", () => {
  const second = line(125, { event: "form_rows_wake", outcome: "sent", rows: 2, batched: false });
  assert.ok(judge({ gateway: quietGateway([sent, second]), agent: queued, submittedAt: SUBMITTED }).failures.some((f) => /2 form_rows_wake lines/.test(f)));
  const three = line(121, { event: "form_rows_wake", outcome: "sent", rows: 3, batched: false });
  assert.ok(judge({ gateway: quietGateway([three]), agent: queued, submittedAt: SUBMITTED }).failures.some((f) => /3 rows/.test(f)));
  const early = line(10, { event: "form_rows_wake", outcome: "sent", rows: 1, batched: false });
  assert.ok(judge({ gateway: quietGateway([early]), agent: queued, submittedAt: SUBMITTED }).failures.some((f) => /before the 2-minute window/.test(f)));
});

test("an empty Observability is never a pass", () => {
  const verdict = judge({ gateway: { total: 0, lines: [] }, agent: { total: 0, lines: [] }, submittedAt: SUBMITTED });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.failures.filter((failure) => /no events at all/.test(failure)).length, 2);
});

test("a missing receipt fails even when the gateway sent", () => {
  const verdict = judge({ gateway: quietGateway([sent]), agent: { total: 8, lines: [] }, submittedAt: SUBMITTED });
  assert.equal(verdict.ok, false);
  assert.ok(verdict.failures.some((failure) => /logged no form_rows_in/.test(failure)));
});

test("readService reads only staging's two Workers, keeps codes, counts every event and names only a refusal's status", async () => {
  await assert.rejects(readService({ service: "context-mcp", from: 0, to: 1, accountId: "acct", token: "t" }), /only staging/);
  const asked = [];
  const fetchImpl = async (url, init) => {
    asked.push(JSON.parse(init.body));
    return Response.json({
      success: true,
      result: {
        events: {
          events: [
            { timestamp: at(121), source: { event: "form_rows_wake", outcome: "sent", rows: 1, batched: false, path: "forms/x/x.csv" } },
            { timestamp: at(2), $metadata: { message: JSON.stringify({ event: "tool_call", outcome: "ok" }) } },
            { timestamp: at(3), source: "plain words, not JSON" },
          ],
        },
      },
    });
  };
  const read = await readService({ service: "context-mcp-staging", from: 0, to: 1, accountId: "acct", token: "t", fetchImpl });
  assert.equal(asked[0].parameters.filters[0].value, "context-mcp-staging");
  assert.equal(read.total, 3);
  assert.deepEqual(
    read.lines.map((entry) => entry.picked),
    [
      { event: "tool_call", outcome: "ok" },
      { event: "form_rows_wake", outcome: "sent", rows: "1", batched: "false" },
    ]
  );
  const refused = async () => new Response(JSON.stringify({ success: false, errors: [{ message: "secret-ish detail" }] }), { status: 403 });
  await assert.rejects(readService({ service: "context-agent-staging", from: 0, to: 1, accountId: "acct", token: "t", fetchImpl: refused }), (error) => error.message === "Observability refused the query (403)");
});
