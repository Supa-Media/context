/**
 * THE PRODUCT'S COUNTERS, READ FROM ANALYTICS ENGINE (`functions/lib/adminFns/usageCounts.ts`).
 *
 * Sabotage record (temporary local edits, reverted):
 *  - `leftOut` not applied: "a left-out workspace is in no figure" fails.
 *  - the family totals asked of everyone: "totals by client family cover the paying alone" fails.
 *  - `ask` answering null on a refusal: "a refusal throws" fails.
 *  - a person's shape not checked: "a person is a 16-hex MAC" fails.
 */

import { USAGE_COLUMNS } from "@context/shared/src/usageMetrics.cjs";
import { describe, expect, test } from "vitest";
import { COUNT_ROWS, MOST_WORKSPACES, personDays, usageCounts, workspaceDays } from "../functions/lib/adminFns/usageCounts";

const ENV = { CLOUDFLARE_ANALYTICS_TOKEN: "t", CLOUDFLARE_ANALYTICS_ACCOUNT_ID: "0".repeat(32) };
const DAY = "2027-01-02";
const since = "timestamp >= toDateTime(1798848000)";

/** Answers each query in turn, keeping what was asked. */
function analytics(...answers: unknown[][]) {
  const asked: string[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    asked.push(String(init.body));
    return new Response(JSON.stringify({ data: answers[asked.length - 1] ?? [] }));
  }) as unknown as typeof fetch;
  return { asked, fetchImpl };
}

describe("the counters", () => {
  test("a left-out workspace is in no figure, and one with no count is not named", async () => {
    const { asked, fetchImpl } = analytics(
      [{ workspace: "ada" }, { workspace: "test1" }, { workspace: "x') OR (1=1" }],
      [{ day: `${DAY} 00:00:00`, active: 1, n0: "12", n1: 0, n2: 3, n3: 0 }],
    );
    const out = await usageCounts(ENV, { firstDay: DAY, leftOut: new Set(["test1", "test2"]), paying: new Set() }, fetchImpl);
    expect(out).toEqual({ counts: [{ metric: "mcp.tool_call", day: DAY, count: 12 }, { metric: "search.query", day: DAY, count: 3 }], active: [{ day: DAY, count: 1 }], workspaces: ["ada"] });
    for (const query of asked) {
      expect(query).toContain("FROM usage_counts WHERE");
      expect(query).toContain(since);
      expect(query).not.toContain("1=1");
    }
    expect(asked[1]).toContain("index1 NOT IN ('test1')");
    // Nobody pays, so the totals by client family are not asked for.
    expect(asked).toHaveLength(2);
  });

  test("totals by client family cover the paying alone, and only families and counters of ours", async () => {
    const day = `${DAY} 00:00:00`;
    const { asked, fetchImpl } = analytics([{ workspace: "ada" }, { workspace: "bo" }], [], [{ family: "claude", day, n0: 40, n1: "90", n2: 2 }, { family: "", day, n0: 5, n1: 5, n2: 5 }]);
    const out = await usageCounts(ENV, { firstDay: DAY, leftOut: new Set(), paying: new Set(["bo", "idle"]) }, fetchImpl);
    expect(asked[2]).toContain(`${since} AND index1 IN ('bo') GROUP BY family, day`);
    expect(out?.counts).toEqual([
      { metric: "mcp.request_tokens.claude", day: DAY, count: 40 },
      { metric: "mcp.response_tokens.claude", day: DAY, count: 90 },
      { metric: "mcp.calls.claude", day: DAY, count: 2 },
    ]);
  });

  test("each number is read from the column the gateway writes it in", async () => {
    const { asked, fetchImpl } = analytics([{ workspace: "ada" }]);
    await usageCounts(ENV, { firstDay: DAY, leftOut: new Set(), paying: new Set(["ada"]) }, fetchImpl);
    const column = (name: (typeof USAGE_COLUMNS)[number]) => `double${USAGE_COLUMNS.indexOf(name) + 1})`;
    expect(asked[1]).toContain(`${column("mcp.tool_call")} AS n0, sum(_sample_interval * ${column("mcp.session")} AS n1`);
    expect(asked[2]).toContain(`${column("mcp.request_tokens")} AS n0`);
    expect(asked[2]).toContain("sum(_sample_interval * double7) AS n2");
  });

  test("no token is null and nothing is asked; a refusal throws; staging reads its own", async () => {
    const quiet = analytics();
    const nobody = { firstDay: DAY, leftOut: new Set<string>(), paying: new Set<string>() };
    expect(await usageCounts({}, nobody, quiet.fetchImpl)).toBeNull();
    expect(quiet.asked).toEqual([]);
    const refused = (async () => new Response("no", { status: 403 })) as unknown as typeof fetch;
    await expect(usageCounts(ENV, nobody, refused)).rejects.toThrow(/could not be read/);
    const full = analytics(Array.from({ length: COUNT_ROWS }, () => ({ workspace: "ada" })));
    await expect(usageCounts(ENV, nobody, full.fetchImpl)).rejects.toThrow(/too many/);
    await usageCounts({ ...ENV, APP_ENV: "staging" }, nobody, quiet.fetchImpl);
    expect(quiet.asked[0]).toContain("FROM usage_counts_staging ");
  });
});

test("a workspace's days carry its tool calls, and a day of anything else is active with none", async () => {
  const { asked, fetchImpl } = analytics([
    { workspace: "ada", day: `${DAY} 00:00:00`, calls: "9" },
    { workspace: "ada", day: "2027-01-03 00:00:00", calls: 0 },
    { workspace: "b'o", day: `${DAY} 00:00:00`, calls: 1 },
  ]);
  expect(await workspaceDays(ENV, DAY, fetchImpl)).toEqual({
    workspaces: [{ workspaceId: "ada", days: [{ day: DAY, calls: 9 }, { day: "2027-01-03", calls: 0 }] }],
    cut: false,
  });
  expect(asked[0]).toContain("sum(_sample_interval * double1) AS calls");
  const full = analytics(Array.from({ length: COUNT_ROWS }, () => ({ workspace: "ada", day: DAY, calls: 1 })));
  expect((await workspaceDays(ENV, DAY, full.fetchImpl)).cut).toBe(true);
  const many = analytics(Array.from({ length: MOST_WORKSPACES + 1 }, (_, i) => ({ workspace: `w${i}`, day: DAY, calls: 1 })));
  const capped = await workspaceDays(ENV, DAY, many.fetchImpl);
  expect([capped.workspaces.length, capped.cut]).toEqual([MOST_WORKSPACES, true]);
  expect(await workspaceDays({}, DAY)).toEqual({ workspaces: [], cut: false });
});

describe("a person's days", () => {
  const P1 = "0123456789abcdef";
  const held = [{ day: "2027-01-01", person: P1, wrote: false, called: true }];

  test("a person is a 16-hex MAC and a kind is wrote or called; rows from before are joined, oldest first", async () => {
    const { asked, fetchImpl } = analytics([
      { person: P1, kind: "called", day: `${DAY} 00:00:00` },
      { person: P1, kind: "wrote", day: `${DAY} 00:00:00` },
      { person: P1, kind: "wrote", day: "2027-01-01 00:00:00" },
      { person: "user_123", kind: "wrote", day: `${DAY} 00:00:00` },
      { person: P1, kind: "texted", day: `${DAY} 00:00:00` },
    ]);
    expect(await personDays(ENV, "2027-01-01", held, 10, fetchImpl)).toEqual({
      activity: [
        { day: "2027-01-01", person: P1, wrote: true, called: true },
        { day: DAY, person: P1, wrote: true, called: true },
      ],
      cut: false,
    });
    expect(asked[0]).toContain("blob1 AS kind");
    expect(asked[0]).toContain("FROM usage_people WHERE");
  });

  test("more than the export takes is said to be cut", async () => {
    const { fetchImpl } = analytics([{ person: P1, kind: "called", day: `${DAY} 00:00:00` }]);
    const out = await personDays(ENV, DAY, held, 1, fetchImpl);
    expect(out).toEqual({ activity: held, cut: true });
  });
});
