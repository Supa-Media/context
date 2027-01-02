import { describe, expect, test } from "vitest";
import { vitalsSince } from "../functions/lib/appVitalPoints";

/**
 * The app's vitals read back from Analytics Engine and joined with an older app's rows (`lib/appVitalPoints.ts`).
 *
 * Sabotage record (temporary local edits, reverted):
 * 1. Keeping the later of two: "one of each kind per launch" fails.
 * 2. Answering [] when refused: "refused, it is an error" fails.
 */

const ENV = { CLOUDFLARE_ANALYTICS_TOKEN: "t", CLOUDFLARE_ANALYTICS_ACCOUNT_ID: "0".repeat(32), APP_ENV: "production" };
const S1 = "0123456789abcdef";
const S2 = "fedcba9876543210";
const none = { vitals: [], cut: false };
function answering(data: unknown[], status = 200) {
  const asked: string[] = [];
  const fetchImpl = (async (_url: unknown, init?: { body?: unknown }) => {
    asked.push(String(init?.body));
    return new Response(JSON.stringify({ data }), { status });
  }) as unknown as typeof fetch;
  return { asked, fetchImpl };
}

describe("the app's vitals from Analytics Engine", () => {
  test("one of each kind per launch, the earliest, joined with the rows, oldest first", async () => {
    const { asked, fetchImpl } = answering([
      { session: S1, kind: "session", platform: "web", at: "2000", ms: 0 },
      { session: S1, kind: "load", platform: "web", at: 2001, ms: 912.4 },
      { session: S2, kind: "error", platform: "ios", at: 1500, ms: 0 },
    ]);
    const held = { vitals: [{ at: 1_000_000, platform: "ios", kind: "session", ms: null, session: S2 }, { at: 2_500_000, platform: "web", kind: "session", ms: null, session: S1 }], cut: false };
    expect(await vitalsSince(ENV, 5_500, held, 100, fetchImpl)).toEqual({
      vitals: [
        { at: 1_000_000, platform: "ios", kind: "session", ms: null, session: S2 },
        { at: 1_500_000, platform: "ios", kind: "error", ms: null, session: S2 },
        { at: 2_000_000, platform: "web", kind: "session", ms: null, session: S1 },
        { at: 2_001_000, platform: "web", kind: "load", ms: 912, session: S1 },
      ],
      cut: false,
    });
    expect(asked[0]).toContain("FROM app_vitals ");
    expect(asked[0]).toContain("toDateTime(5)");
  });

  test("a point not shaped as the gateway writes it is dropped, and a full list says it is cut", async () => {
    const odd = [
      { session: "user_1", kind: "session", platform: "web", at: 1, ms: 0 },
      { session: S1, kind: "nora", platform: "web", at: 1, ms: 0 },
      { session: S1, kind: "session", platform: "nora", at: 1, ms: 0 },
      { session: S1, kind: "load", platform: "web", at: 1, ms: "x" },
    ];
    expect(await vitalsSince(ENV, 0, none, 100, answering(odd).fetchImpl)).toEqual(none);
    const two = ["session", "error"].map((kind, i) => ({ session: S1, kind, platform: "web", at: i + 1, ms: 0 }));
    const cut = await vitalsSince(ENV, 0, none, 1, answering(two).fetchImpl);
    expect([cut.vitals.length, cut.cut]).toEqual([1, true]);
  });

  test("with no token the rows stand alone; refused, it is an error", async () => {
    const held = { vitals: [{ at: 1, platform: "web", kind: "session", ms: null, session: S1 }], cut: false };
    expect(await vitalsSince({}, 0, held, 100, answering([]).fetchImpl)).toEqual(held);
    await expect(vitalsSince(ENV, 0, held, 100, answering([], 403).fetchImpl)).rejects.toThrow("could not be read");
  });
});
