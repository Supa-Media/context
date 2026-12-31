/** Hosted sites' visits, read from Analytics Engine: what is asked, and what an odd or missing answer becomes. */

import { expect, test, vi } from "vitest";
import { hostedSites, siteKey, siteVisits } from "../functions/lib/websites/siteVisits";

const ENV = { CLOUDFLARE_ANALYTICS_TOKEN: "fake-token", CLOUDFLARE_ANALYTICS_ACCOUNT_ID: "0".repeat(32) };
const ATLAS = "ws_atlas" as never;
const NOW = Date.UTC(2027, 0, 31);
const answers = (data: unknown, status = 200) => vi.fn(async (..._args: unknown[]) => Response.json({ data }, { status }));
const queryOf = (fetchImpl: ReturnType<typeof answers>) => String((fetchImpl.mock.calls[0]![1] as RequestInit).body);

test("each workspace's visits are kept under its own key, which does not say its id", async () => {
  const [a, b] = [await siteKey(ATLAS), await siteKey("ws_beta" as never)];
  expect(a).toMatch(/^[0-9a-f]{32}$/);
  expect(a).not.toBe(b);
  const fetchImpl = answers([]);
  await siteVisits(ENV, ATLAS, NOW, fetchImpl as never);
  expect(queryOf(fetchImpl)).toContain(`index1 = '${a}'`);
});

test("a slow answer is unknown, after two seconds", async () => {
  vi.useFakeTimers();
  try {
    const waiting = siteVisits(ENV, ATLAS, NOW, (() => new Promise(() => undefined)) as never);
    await vi.advanceTimersByTimeAsync(2_100);
    expect(await waiting).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test("no token and a failed answer are unknown; an empty one is nobody", async () => {
  expect(await siteVisits({}, ATLAS, NOW, answers([]) as never)).toBeNull();
  expect(await siteVisits(ENV, ATLAS, NOW, answers([], 500) as never)).toBeNull();
  expect(await hostedSites(ENV, 7, NOW, answers([], 500) as never)).toBeNull();
  expect(await siteVisits(ENV, ATLAS, NOW, answers([]) as never)).toEqual({ week: 0, month: 0, pages: [] });
});

test("staging reads its own counts", async () => {
  const fetchImpl = answers([]);
  await siteVisits({ ...ENV, APP_ENV: "staging" }, ATLAS, NOW, fetchImpl as never);
  expect(queryOf(fetchImpl)).toContain("FROM site_visits_staging ");
});

test("the staff list adds a site's pages up, most visited first, and drops what makes no sense", async () => {
  const fetchImpl = answers([
    { site: "k2", name: "beta", page: "/", n: "8" },
    { site: "k1", name: "atlas", page: "/about", n: 6 },
    { site: "k1", name: "atlas-old", page: "/", n: 5 },
    // Somebody else's site, under a name the first one gave up.
    { site: "k3", name: "atlas-old", page: "/", n: 2 },
    { site: "k4", name: "<b>", page: "/", n: 99 },
    { site: "k5", name: "gamma", page: "/", n: "x" },
  ]);
  expect(await hostedSites(ENV, 7, NOW, fetchImpl as never)).toEqual([
    { site: "atlas", visits: 11, topPage: "/about" },
    { site: "beta", visits: 8, topPage: "/" },
    { site: "atlas-old", visits: 2, topPage: "/" },
  ]);
  expect(queryOf(fetchImpl)).toContain(`toDateTime(${(NOW - 7 * 86_400_000) / 1000})`);
});
