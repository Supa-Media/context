/** Hosted sites' visits, read from Analytics Engine: what is asked, and what an odd or missing answer becomes. */

import { expect, test, vi } from "vitest";
import { hostedSites, siteVisits } from "../functions/lib/websites/siteVisits";

const ENV = { CLOUDFLARE_ANALYTICS_TOKEN: "fake-token", CLOUDFLARE_ANALYTICS_ACCOUNT_ID: "0".repeat(32) };
const NOW = Date.UTC(2027, 0, 31);
const answers = (data: unknown, status = 200) => vi.fn(async (..._args: unknown[]) => Response.json({ data }, { status }));
const queryOf = (fetchImpl: ReturnType<typeof answers>) => String((fetchImpl.mock.calls[0]![1] as RequestInit).body);

test("a name that could not be a site's is never asked about", async () => {
  const fetchImpl = answers([]);
  for (const handle of ["", "a' OR '1'='1", "Atlas", "a/b"]) expect(await siteVisits(ENV, handle, NOW, fetchImpl as never)).toBeNull();
  expect(fetchImpl).not.toHaveBeenCalled();
});

test("no token and a failed answer are unknown; an empty one is nobody", async () => {
  expect(await siteVisits({}, "atlas", NOW, answers([]) as never)).toBeNull();
  expect(await siteVisits(ENV, "atlas", NOW, answers([], 500) as never)).toBeNull();
  expect(await hostedSites(ENV, 7, NOW, answers([], 500) as never)).toBeNull();
  expect(await siteVisits(ENV, "atlas", NOW, answers([]) as never)).toEqual({ week: 0, month: 0, pages: [] });
});

test("staging reads its own counts", async () => {
  const fetchImpl = answers([]);
  await siteVisits({ ...ENV, APP_ENV: "staging" }, "atlas", NOW, fetchImpl as never);
  expect(queryOf(fetchImpl)).toContain("FROM site_visits_staging ");
});

test("the staff list adds a site's pages up, most visited first, and drops what makes no sense", async () => {
  const fetchImpl = answers([
    { site: "atlas", page: "/about", n: 6 },
    { site: "beta", page: "/", n: "8" },
    { site: "atlas", page: "/", n: 5 },
    { site: "<b>", page: "/", n: 99 },
    { site: "gamma", page: "/", n: "x" },
  ]);
  expect(await hostedSites(ENV, 7, NOW, fetchImpl as never)).toEqual([
    { site: "atlas", visits: 11, topPage: "/about" },
    { site: "beta", visits: 8, topPage: "/" },
  ]);
  expect(queryOf(fetchImpl)).toContain(`toDateTime(${(NOW - 7 * 86_400_000) / 1000})`);
});
