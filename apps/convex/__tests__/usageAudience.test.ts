import { describe, expect, test } from "vitest";
import { usageAnalytics } from "../functions/lib/adminFns/usageAnalytics";
import { audienceQuery, audienceWindow, shapeAudience } from "../functions/lib/adminFns/usageAudience";

/** Who is visiting, when and from where: the window asked for, and nothing but fixed words and numbers back. */

const NOW = Date.UTC(2026, 11, 22, 17, 20);
const WINDOW = audienceWindow(30, NOW);

describe("the window", () => {
  test("whole UTC days as the tiles count them, ending now", () => {
    expect(WINDOW).toEqual({ from: Date.UTC(2026, 10, 23), until: NOW });
  });

  test("one day is the last 24 clock hours, each hour once", () => {
    expect(audienceWindow(1, NOW)).toEqual({ from: Date.UTC(2026, 11, 21, 18), until: NOW });
  });
});

describe("the question", () => {
  const query = audienceQuery(WINDOW);

  test("our two hosts only, in Eastern Time, with a limit on every part", () => {
    expect(query).toContain("properties.$host IN ('context.lc', 'tex.lc')");
    expect(query).toContain("'America/New_York'");
    expect(query.split(" UNION ALL ")).toHaveLength(5);
    for (const part of query.split(" UNION ALL ")) expect(part).toMatch(/ LIMIT \d+$/);
  });

  test("bots are counted from their own event, and never among visits", () => {
    const parts = query.split(" UNION ALL ");
    expect(parts.filter((part) => part.includes("AND event = '$bot_pageview' GROUP BY"))).toHaveLength(1);
    for (const part of parts.slice(0, 3)) expect(part).toContain("countIf(event = '$bot_pageview') = 0)");
  });

  test("the staff pages are our team, never likely people, though tex.lc sends no account", () => {
    expect(query).toContain("multiIf(countIf(event = '$screen' AND properties.$screen_name = '/admin') > 0 OR");
  });

  test("somebody who signs in during the visit stays the visitor they arrived as", () => {
    expect(query).toContain("countIf(event = 'signin_code_submitted') = 0), 'signed_in'");
  });
});

describe("the answer", () => {
  const rows = [
    ["who", "both", "people", 12, 9],
    ["who", "both", "signed_in", "4", "2"],
    ["who", "tex.lc", "unclear", 3, 3],
    ["who", "both", "admin", 99, 99],
    ["hour", "both", "7 21", 5, 4],
    ["hour", "both", "1 0", 2, 2],
    ["hour", "both", "8 3", 9, 9],
    ["hour", "both", "1 24", 9, 9],
    ["source", "both", "google", 3, 3],
    ["source", "both", "instagram", 7, 5],
    ["source", "both", "https://intranet.example/payroll", 8, 8],
    ["source", "both", "__proto__", 8, 8],
    ["bots", "context.lc", "", 6, 6],
    ["bots", "tex.lc", "", 5, 5],
    ["who", "staging.context.lc", "people", 50, 50],
    ["since", "", "1798000000", 20, 10],
  ];
  const shaped = shapeAudience(rows, WINDOW);
  const both = shaped.sites[0];

  test("three sites in order, and none we did not name", () => {
    expect(shaped.sites.map((s) => s.site)).toEqual(["both", "context.lc", "tex.lc"]);
    expect(JSON.stringify(shaped)).not.toContain("staging");
  });

  test("the kinds, with a missing one as zero", () => {
    expect(both).toMatchObject({ people: { visits: 12, unique: 9 }, signedIn: { visits: 4, unique: 2 }, unclear: { visits: 0, unique: 0 } });
    expect(both.bots).toBe(11);
    expect(shaped.sites[2]).toMatchObject({ unclear: { visits: 3, unique: 3 }, bots: 5 });
  });

  test("Monday midnight is first, Sunday 9 PM is where it belongs, and an hour that cannot be is dropped", () => {
    expect(both.hours).toHaveLength(168);
    expect(both.hours[0]).toBe(2);
    expect(both.hours[6 * 24 + 21]).toBe(5);
    expect(both.hours.reduce((a, b) => a + b, 0)).toBe(7);
  });

  test("only the fixed sources, most first, whatever a client sent", () => {
    expect(both.sources).toEqual([{ source: "instagram", visits: 7 }, { source: "google", visits: 3 }]);
  });

  test("when recording began, or null before it has", () => {
    expect(shaped.since).toBe(1_798_000_000_000);
    expect(shapeAudience([["since", "", "0", 0, 0]], WINDOW).since).toBeNull();
    expect(shapeAudience([], WINDOW).since).toBeNull();
  });
});

test("a failed count leaves the rest of the page standing", async () => {
  const fetchImpl = (async (_url: string, init: RequestInit) =>
    String(init.body).includes("$bot_pageview") ? new Response("no", { status: 500 }) : new Response(JSON.stringify({ results: [] }), { status: 200 })) as unknown as typeof fetch;
  const result = await usageAnalytics({ POSTHOG_PERSONAL_API_KEY: "phx_fixture_key_not_real", POSTHOG_PROJECT_ID: "12345" }, 7, { fetchImpl, now: NOW });
  expect(result).toMatchObject({ connected: true, error: null, audience: null });
});
