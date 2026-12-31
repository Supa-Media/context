import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { insertTurn } from "../functions/lib/agentTurnMark";
import { dayKey } from "../functions/lib/usage";
import { callsOf, connectorsOf, repliesOf, timingDatasets, timingQueries, usageTimings } from "../functions/lib/usagePeopleTimings";
import { MAX_PEOPLE_PER_REPORT, PEOPLE_RETENTION_DAYS, peopleMarks } from "../functions/usagePeople";
import { createUser, createWorkspace, gatewayPost, seedGrant, setupTest, TEST_GATEWAY_SECRET } from "./fixtures.helpers";

/**
 * THE CONTEXT USAGE SOURCE's control-plane half (`functions/usagePeople.ts`, `POST /gateway/usage` `people`,
 * `POST /gateway/usage/export`). One row per person per day, keyed by the gateway's MAC, never an account id.
 *
 * Sabotage record (temporary local edits, reverted):
 * 1. `mark` inserting on every call: "a person is one row a day, however often they are marked" fails.
 * 2. `peopleMarks` accepting any string as a person: "a person is a 16-hex MAC" fails.
 * 3. `exportRows` keeping group turns: "only a person's own 1:1 texts count as texting" fails.
 * 4. The export route built with no gateway check: "the export is the gateway's alone" fails.
 * 5. `exportRows` keeping content reports: "bug reports are the sent ones, by reference and channel" fails.
 * 6. `markFeedbackAnswered` overwriting an answer, or `exportRows` without the answered lookup: "a report's first
 *    answer is stamped once ..." fails.
 */

const P1 = "0123456789abcdef";
const P2 = "fedcba9876543210";
const DAY = 86_400_000;

function turn(workspaceId: Id<"workspaces">, grantId: Id<"oauthGrants">, at: number, kind: "one" | "group" | "job", outcome: "answered" | "failed" = "answered") {
  return {
    workspaceId,
    grantId,
    client: "texts" as const,
    kind,
    provider: "builtin",
    model: "fake-model",
    outcome,
    at,
    ms: 1000,
    modelMs: 600,
    toolMs: 400,
    rounds: 1,
    inputTokens: 1,
    outputTokens: 1,
    trace: [{ kind: "model" as const, ok: true, ms: 600 }],
  };
}

describe("people marks", () => {
  test("a person is a 16-hex MAC and a kind is wrote or called; anything else is dropped", () => {
    expect(peopleMarks([{ person: P1, kind: "wrote" }, { person: P1, kind: "wrote" }, { person: P2, kind: "called" }])).toEqual([
      { person: P1, kind: "wrote" },
      { person: P2, kind: "called" },
    ]);
    for (const bad of [{ person: "user_123", kind: "wrote" }, { person: P1.toUpperCase(), kind: "wrote" }, { person: P1, kind: "texted" }, { person: P1, kind: "__proto__" }, null, "x"]) {
      expect(peopleMarks([bad])).toEqual([]);
    }
    expect(peopleMarks("nope")).toEqual([]);
    const many = Array.from({ length: MAX_PEOPLE_PER_REPORT + 10 }, (_, i) => ({ person: i.toString(16).padStart(16, "0"), kind: "called" }));
    expect(peopleMarks(many)).toHaveLength(MAX_PEOPLE_PER_REPORT);
  });

  test("a person is one row a day, however often they are marked, with both flags", async () => {
    const t = setupTest();
    const at = Date.parse("2026-11-25T10:00:00Z");
    await t.mutation(internal.functions.usagePeople.mark, { people: [{ person: P1, kind: "called" }], at });
    await t.mutation(internal.functions.usagePeople.mark, { people: [{ person: P1, kind: "called" }], at: at + 1000 });
    await t.mutation(internal.functions.usagePeople.mark, { people: [{ person: P1, kind: "wrote" }], at: at + 2000 });
    await t.mutation(internal.functions.usagePeople.mark, { people: [{ person: P1, kind: "wrote" }], at: at + DAY });
    const rows = await t.run((ctx) => ctx.db.query("usagePeopleDaily").collect());
    expect(rows.map(({ day, person, wrote, called }) => ({ day, person, wrote, called }))).toEqual([
      { day: "2026-11-25", person: P1, wrote: true, called: true },
      { day: "2026-11-26", person: P1, wrote: true, called: undefined },
    ]);
    // Exactly the kept keys: nothing a path, a tool or an account could sit in.
    expect(Object.keys(rows[0]).sort()).toEqual(["_creationTime", "_id", "at", "called", "day", "person", "wrote"]);
  });

  test("person-days past their retention are pruned", async () => {
    const t = setupTest();
    const now = Date.parse("2026-11-25T10:00:00Z");
    await t.mutation(internal.functions.usagePeople.mark, { people: [{ person: P1, kind: "called" }], at: now - (PEOPLE_RETENTION_DAYS + 2) * DAY });
    await t.mutation(internal.functions.usagePeople.mark, { people: [{ person: P2, kind: "called" }], at: now - DAY });
    await t.mutation(internal.functions.usagePeople.prune, { at: now });
    const rows = await t.run((ctx) => ctx.db.query("usagePeopleDaily").collect());
    expect(rows.map((row) => row.person)).toEqual([P2]);
  });

  test("POST /gateway/usage carries people marks, and the day is the deployment's", async () => {
    const t = setupTest();
    const response = await gatewayPost(t, "/gateway/usage", { people: [{ person: P1, kind: "called", day: "2020-01-01" }, { person: "not-a-mac", kind: "called" }] });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ applied: 1 });
    const rows = await t.run((ctx) => ctx.db.query("usagePeopleDaily").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].day).toBe(dayKey(Date.now()));
  });
});

describe("the export", () => {
  test("only a person's own 1:1 texts count as texting, by their personal workspace's owner", async () => {
    const t = setupTest();
    const ada = await createUser(t, "ada@example.invalid");
    const own = await createWorkspace(t, ada, "ada", { kind: "personal" });
    const team = await createWorkspace(t, ada, "crew-ada", { kind: "shared" });
    const grant = await seedGrant(t, own, ada, "context_texts", "hash-ada");
    const teamGrant = await seedGrant(t, team, ada, "context_texts", "hash-team");
    const now = Date.now();
    await t.run(async (ctx) => {
      await insertTurn(ctx, turn(own, grant, now - 3000, "one"));
      await insertTurn(ctx, turn(own, grant, now - 2000, "one", "failed"));
      await insertTurn(ctx, turn(own, grant, now - 1000, "group"));
      await insertTurn(ctx, turn(own, grant, now - 500, "job"));
      await insertTurn(ctx, turn(team, teamGrant, now - 400, "one"));
    });
    const out = await t.query(internal.functions.usagePeople.exportRows, { since: now - DAY });
    expect(out.texts).toEqual([
      { at: now - 3000, userId: ada, outcome: "answered" },
      { at: now - 2000, userId: ada, outcome: "failed" },
    ]);
    expect(out.signups.map((row: { userId: string }) => row.userId)).toEqual([ada]);
    expect(out.cut).toBe(false);
  });

  test("bug reports are the sent ones, by reference and channel, never a report about content or one still sending", async () => {
    const t = setupTest();
    const ada = await createUser(t, "ada@example.invalid");
    const now = Date.now();
    const receipt = (n: number, extra: Record<string, unknown>) => ({ userId: ada, clientReportId: `c${n}`, eventId: String(n).repeat(32), state: "sent" as const, createdAt: now - n * 1000, ...extra });
    await t.run(async (ctx) => {
      await ctx.db.insert("feedbackReceipts", receipt(1, { channel: "tex" }));
      await ctx.db.insert("feedbackReceipts", receipt(2, { channel: "app" }));
      await ctx.db.insert("feedbackReceipts", receipt(3, { channel: "content" }));
      await ctx.db.insert("feedbackReceipts", receipt(4, { channel: "agent", state: "sending" }));
      await ctx.db.insert("feedbackReceipts", receipt(5, {}));
      await ctx.db.insert("feedbackReceipts", receipt(6, { channel: "tex-group", createdAt: now - 10 * DAY }));
    });
    const out = await t.query(internal.functions.usagePeople.exportRows, { since: now - DAY });
    expect(out.bugs).toEqual([
      { at: now - 2000, userId: ada, channel: "app", reference: "2".repeat(32) },
      { at: now - 1000, userId: ada, channel: "tex", reference: "1".repeat(32) },
    ]);
    // The bug sheet's own first run reaches back further than the others'.
    const back = await t.query(internal.functions.usagePeople.exportRows, { since: now - DAY, bugsSince: now - 30 * DAY });
    expect(back.bugs.map((row: { channel: string }) => row.channel)).toEqual(["tex-group", "app", "tex"]);
  });

  test("a report's first answer is stamped once, and a report answered in the window comes again though filed before it", async () => {
    const t = setupTest();
    const ada = await createUser(t, "ada@example.invalid");
    const now = Date.now();
    const old = "7".repeat(32);
    const fresh = "8".repeat(32);
    const sending = "9".repeat(32);
    await t.run(async (ctx) => {
      await ctx.db.insert("feedbackReceipts", { userId: ada, clientReportId: "c7", eventId: old, state: "sent", createdAt: now - 10 * DAY, channel: "agent" });
      await ctx.db.insert("feedbackReceipts", { userId: ada, clientReportId: "c8", eventId: fresh, state: "sent", createdAt: now - 3000, channel: "app" });
      await ctx.db.insert("feedbackReceipts", { userId: ada, clientReportId: "c9", eventId: sending, state: "sending", createdAt: now - 2000, channel: "app" });
    });
    const mark = internal.functions.feedback.markFeedbackAnswered;
    expect(await t.mutation(mark, { eventId: old, at: now - 1000 })).toBe(true);
    // The first answer is the one measured: a later reply never moves it.
    expect(await t.mutation(mark, { eventId: old, at: now })).toBe(true);
    // Nothing to answer: no such report, or one not yet sent.
    expect(await t.mutation(mark, { eventId: "a".repeat(32) })).toBe(false);
    expect(await t.mutation(mark, { eventId: sending })).toBe(false);
    const out = await t.query(internal.functions.usagePeople.exportRows, { since: now - DAY });
    expect(out.bugs).toEqual([
      { at: now - 10 * DAY, userId: ada, channel: "agent", reference: old, answeredAt: now - 1000 },
      { at: now - 3000, userId: ada, channel: "app", reference: fresh },
    ]);
  });

  test("the export is the gateway's alone", async () => {
    const t = setupTest();
    for (const secret of [null, `${TEST_GATEWAY_SECRET}x`]) {
      const response = await gatewayPost(t, "/gateway/usage/export", { since: 0 }, { secret });
      expect(response.status).toBe(401);
    }
    const ok = await gatewayPost(t, "/gateway/usage/export", { since: 0 });
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(Object.keys(body).sort()).toEqual(["activity", "bugs", "calls", "connectors", "cut", "firstDay", "groupTexts", "onboarding", "replies", "signups", "staffPeople", "testPeople", "texts", "timingsError", "vitals"]);
    expect(body.calls).toEqual([]);
    expect(body.connectors).toEqual([]);
    expect(typeof body.timingsError).toBe("string");
  });
});

describe("the timings, from Analytics Engine", () => {
  test("the queries are built from a number and this deployment's datasets", () => {
    const q = timingQueries(timingDatasets({ APP_ENV: "staging" }), 1_764_000_000_123);
    expect(q.calls).toContain("FROM mcp_entry_staging");
    expect(q.calls).toContain("toDateTime(1764000000)");
    expect(q.replies).toContain("FROM tex_text_timing_staging");
    // Connector outcomes come from their own dataset, never the sampled timings (2026-11-30: weights 1 to 6 there).
    expect(q.connectors).toContain("FROM connector_calls_staging ");
    expect(q.connectors).not.toContain("mcp_entry");
    expect(q.connectors).toContain("_sample_interval AS weight");
    expect(q.connectors).toContain("blob3 AS step");
    expect(q.connectors).toContain("blob1 IN ('mcp', 'tex')");
    expect(q.connectors).toContain("startsWith(blob3, 'connector:')");
    expect(q.connectors).toContain("toDateTime(1764000000)");
  });

  test("rows not shaped as the gateway writes them are dropped", () => {
    expect(
      callsOf([
        { timestamp: "2026-11-25 05:00:00", call: "tools/call:orient", state: "ok", client: "Claude", ms: "546.4", weight: "3" },
        { timestamp: "2026-11-25 05:00:01", call: "tools/call:write:remember", state: "failed", client: "<b>x</b>", ms: 90, weight: 0 },
        { timestamp: "2026-11-25 05:00:02", call: "tools/call:DROP TABLE", state: "ok", client: "", ms: 1, weight: 1 },
        { timestamp: "nope", call: "tools/call:fetch", state: "ok", client: "", ms: 1, weight: 1 },
      ]),
    ).toEqual([
      { at: Date.parse("2026-11-25T05:00:00Z"), tool: "orient", ms: 546, ok: true, client: "Claude", weight: 3 },
      { at: Date.parse("2026-11-25T05:00:01Z"), tool: "write:remember", ms: 90, ok: false, client: "", weight: 1 },
    ]);
    expect(repliesOf([{ timestamp: "2026-11-25 05:00:00", kind: "one", first: 12271 }, { timestamp: "2026-11-25 05:00:00", kind: "x", first: 1 }])).toEqual([
      { at: Date.parse("2026-11-25T05:00:00Z"), kind: "one", seconds: 12.3 },
    ]);
  });

  test("connector points keep a surface, a tool, an action, a closed cause code and the client, and drop anything else", () => {
    const good = { timestamp: "2026-11-25 05:00:00", surface: "mcp", step: "connector:send:email", state: "ok", client: "Claude", cause: "", ms: "812.4", weight: "2" };
    const out = connectorsOf([
      good,
      { timestamp: "2026-11-25 05:00:01", surface: "tex", step: "connector:send:calendar", state: "ok", client: "Tex", cause: "held", ms: 300, weight: 3 },
      { timestamp: "2026-11-25 05:00:02", surface: "mcp", step: "connector:send:email", state: "failed", client: "Claude", cause: "refused", ms: 120, weight: 1 },
      { timestamp: "2026-11-25 05:00:03", surface: "mcp", step: "connector:send:email", state: "failed", client: "", cause: "Permission denied: alice@example.com", ms: 5, weight: 1 },
      { timestamp: "2026-11-25 05:00:04", surface: "mcp", step: "connector:send:email", state: "failed", client: "<b>x</b>", cause: "5xx", ms: 5, weight: 0 },
      { timestamp: "2026-11-25 05:00:05", surface: "mcp", step: "connector:send:email:extra", state: "ok", client: "", cause: "", ms: 5, weight: 1 },
      { timestamp: "2026-11-25 05:00:06", surface: "mcp", step: "connector:../x", state: "ok", client: "", cause: "", ms: 5, weight: 1 },
      { timestamp: "2026-11-25 05:00:07", surface: "mcp", step: "to_response", state: "ok", client: "", cause: "", ms: 5, weight: 1 },
      { timestamp: "2026-11-25 05:00:08", surface: "door", step: "connector:send:email", state: "ok", client: "", cause: "", ms: 5, weight: 1 },
      { timestamp: "nope", surface: "mcp", step: "connector:send:email", state: "ok", client: "", cause: "", ms: 5, weight: 1 },
    ]);
    expect(out).toEqual([
      { at: Date.parse("2026-11-25T05:00:00Z"), tool: "send", action: "email", ok: true, cause: "", client: "Claude", surface: "mcp", ms: 812, weight: 2 },
      { at: Date.parse("2026-11-25T05:00:01Z"), tool: "send", action: "calendar", ok: true, cause: "held", client: "Tex", surface: "tex", ms: 300, weight: 3 },
      { at: Date.parse("2026-11-25T05:00:02Z"), tool: "send", action: "email", ok: false, cause: "refused", client: "Claude", surface: "mcp", ms: 120, weight: 1 },
      { at: Date.parse("2026-11-25T05:00:03Z"), tool: "send", action: "email", ok: false, cause: "other", client: "", surface: "mcp", ms: 5, weight: 1 },
      { at: Date.parse("2026-11-25T05:00:04Z"), tool: "send", action: "email", ok: false, cause: "5xx", client: "", surface: "mcp", ms: 5, weight: 1 },
    ]);
    // Nothing of a cause's words, a client's odd text or an address reaches the output.
    const dumped = JSON.stringify(out);
    expect(dumped.includes("alice@example.com")).toBe(false);
    expect(dumped.includes("Permission")).toBe(false);
    expect(dumped.includes("<b>")).toBe(false);
  });

  test("each deployment reads its own connector dataset", () => {
    expect(timingDatasets({})).toEqual({ calls: "mcp_entry", replies: "tex_text_timing", connectors: "connector_calls" });
    expect(timingDatasets({ APP_ENV: " Staging " }).connectors).toBe("connector_calls_staging");
  });

  test("the connectors query is the one sent for connector rows, and reads the new dataset", async () => {
    const sent: string[] = [];
    const env = { CLOUDFLARE_ANALYTICS_TOKEN: "t", CLOUDFLARE_ANALYTICS_ACCOUNT_ID: "0".repeat(32) };
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const body = String(init.body);
      sent.push(body);
      const data = body.includes("FROM connector_calls ")
        ? [{ timestamp: "2026-11-29 23:56:44", surface: "mcp", step: "connector:send:api", state: "ok", client: "Claude", cause: "", ms: 900, weight: 1 }]
        : [];
      return new Response(JSON.stringify({ data }));
    }) as unknown as typeof fetch;
    const out = await usageTimings(env, 0, fetchImpl);
    expect(sent.filter((q) => q.includes("FROM connector_calls "))).toHaveLength(1);
    expect(out.connectors).toEqual([{ at: Date.parse("2026-11-29T23:56:44Z"), tool: "send", action: "api", ok: true, cause: "", client: "Claude", surface: "mcp", ms: 900, weight: 1 }]);
  });

  test("a failed read says so and returns nothing", async () => {
    const env = { CLOUDFLARE_ANALYTICS_TOKEN: "t", CLOUDFLARE_ANALYTICS_ACCOUNT_ID: "0".repeat(32) };
    const down = await usageTimings(env, 0, (async () => new Response("no", { status: 403 })) as typeof fetch);
    expect(down).toEqual({ calls: [], replies: [], connectors: [], error: "Cloudflare answered 403" });
  });
});
