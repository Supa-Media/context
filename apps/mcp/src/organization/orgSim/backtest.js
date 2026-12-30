/**
 * What-if forks and backtests for the organization simulator (`engine.js`).
 *
 * A fork runs the same asks with the same seed twice, once as the chart and policies stand and once with one change
 * (a policy's Markdown, a seat's holder, builder capacity), so the difference between the two days is the change's,
 * not the dice's. A backtest fits the free parameters on one span of the past and scores the prediction on the next:
 * ships counted in the scored span and each seat's median wait, against what the ledger and the mail show.
 */
import { HOUR, simulate } from "./engine.js";

/** `input` with `change` applied: `{policies?: {area: markdown}, seats?: [{position, actor, kind?}], links?, options?}`. */
export function applyChange(input, change = {}) {
  const seats = new Map((change.seats ?? []).map((s) => [s.position, s]));
  for (const id of seats.keys()) if (!input.positions.some((p) => p.id === id)) throw new Error(`No position ${id} to move`);
  return {
    ...input,
    positions: input.positions.map((p) => {
      const move = seats.get(p.id);
      if (!move) return p;
      // `actor: null` vacates the seat; leaving `actor` out keeps its holder (a change of kind alone).
      return { ...p, actor: Object.hasOwn(move, "actor") ? move.actor : p.actor, kind: move.kind ?? p.kind };
    }),
    links: change.links ?? input.links,
    policies: { ...input.policies, ...change.policies },
    options: { ...input.options, ...change.options },
  };
}

/** The same day twice, side by side: `{base, fork, delta}`. */
export function forkDay(input, change) {
  const base = simulate(input);
  const fork = simulate(applyChange(input, change));
  const d = (k) => (base[k] === null || fork[k] === null ? null : fork[k] - base[k]);
  return { base, fork, delta: { shipped: d("shipped"), medianHoursToShip: d("medianHoursToShip"), escalated: d("escalated"), humanAsks: d("humanAsks") } };
}

const median = (xs) => {
  const s = xs.filter((x) => x !== null && Number.isFinite(x)).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};

/** Ships inside `[from, to)` and the median ask-to-ship hours of those ships, for one run. */
export function shipsIn(result, from, to) {
  const shipped = result.projects.filter((p) => p.shippedAt !== null && p.shippedAt >= from && p.shippedAt < to);
  return { shipped: shipped.length, medianHoursToShip: median(shipped.map((p) => (p.shippedAt - p.arriveAt) / HOUR)) };
}

/**
 * Average `runs` seeds of `input` and score the span `[from, to)` against `actual`
 * (`{shipped, medianHoursToShip, seatWaitsMs: {actor: ms}}`). Error is predicted less actual, and its share of actual.
 */
export function score(input, { from, to, actual, runs = 20 }) {
  const per = Array.from({ length: runs }, (_, i) => {
    const result = simulate({ ...input, options: { ...input.options, seed: (input.options?.seed ?? 7) + i } });
    return { ...shipsIn(result, from, to), seats: result.seats };
  });
  const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const shipped = mean(per.map((p) => p.shipped));
  const hours = median(per.map((p) => p.medianHoursToShip));
  const seats = {};
  for (const [actor, ms] of Object.entries(actual.seatWaitsMs ?? {})) {
    const predicted = median(per.flatMap((p) => p.seats.filter((s) => s.actor === actor).map((s) => s.medianWaitMs)));
    if (predicted !== null) seats[actor] = { predictedMs: predicted, actualMs: ms, error: (predicted - ms) / ms };
  }
  return {
    runs,
    shipped: { predicted: shipped, actual: actual.shipped, error: actual.shipped ? (shipped - actual.shipped) / actual.shipped : null, low: Math.min(...per.map((p) => p.shipped)), high: Math.max(...per.map((p) => p.shipped)) },
    medianHoursToShip: { predicted: hours, actual: actual.medianHoursToShip ?? null, error: hours !== null && actual.medianHoursToShip ? (hours - actual.medianHoursToShip) / actual.medianHoursToShip : null },
    seats,
  };
}

/**
 * Pick the option values in `grid` (`{name: [values]}`) whose run of `input` best matches `actual` over `[from, to)`,
 * by squared share-of-actual error on ships and median hours to ship, weighted by `weights`. Fit on one span, `score` the next.
 */
export function fit(input, { grid, from, to, actual, runs = 8, weights = { shipped: 1, hours: 1 } }) {
  const names = Object.keys(grid);
  const combos = names.reduce((acc, name) => acc.flatMap((c) => grid[name].map((v) => ({ ...c, [name]: v }))), [{}]);
  let best = null;
  for (const options of combos) {
    const s = score({ ...input, options: { ...input.options, ...options } }, { from, to, actual, runs });
    const loss = weights.shipped * (s.shipped.error ?? 1) ** 2 + weights.hours * (s.medianHoursToShip.error ?? 1) ** 2;
    if (!best || loss < best.loss) best = { options, loss, score: s };
  }
  return best;
}
