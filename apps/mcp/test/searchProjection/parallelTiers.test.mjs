import { createSearchBudget, searchProjection } from "./fixtures.mjs";

/**
 * THE TWO TIERS GO OUT TOGETHER.
 *
 * A personal connection reads both FTS tables, and this client talks to D1
 * over Cloudflare's HTTP API rather than a native binding — the databases are
 * created per workspace at runtime and a Worker's D1 bindings are fixed at
 * deploy time, so there is no binding to have. Each tier is therefore a full
 * HTTPS request, and awaiting them one at a time made the fast path's floor
 * two round trips when its whole claim is to be one.
 *
 * Proved by construction rather than by a stopwatch: the stub below does not
 * answer the first query until the second has arrived. Serially that is a
 * deadlock, so a `searchProjection` that awaits in a loop cannot finish this
 * check — and a timer turns the hang into a failure rather than a stuck suite.
 */
export async function runParallelTierChecks(check) {
  const gate = { calls: 0, release: null };
  const both = new Promise((resolve) => {
    gate.release = resolve;
  });
  const client = {
    async query() {
      gate.calls += 1;
      if (gate.calls >= 2) gate.release();
      await both;
      return [];
    },
  };

  const answered = await Promise.race([
    searchProjection(client, { query: "quokka", tier: "private" }).then(() => "answered"),
    new Promise((resolve) => setTimeout(() => resolve("hung"), 2_000)),
  ]);
  check("a personal caller's two tiers are queried together, not one after the other", answered === "answered");
  check("and both really were asked", gate.calls === 2);

  // The budget is settled for every table before any of them runs, so a pass
  // that cannot afford the second never issues the first. A reserve taken out
  // of what the previous stage happened to leave is not a reserve.
  const spent = [];
  const counted = {
    async query() {
      spent.push(1);
      return [];
    },
  };
  const budget = createSearchBudget(1);
  const refused = await searchProjection(counted, {
    query: "quokka",
    tier: "private",
    budget,
  });
  check("a budget too small for both tiers answers nothing", refused === null);
  check("and issues no query at all", spent.length === 0);
}
