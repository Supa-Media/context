/**
 * Whether an orchestrator scores no lower than the box coordinator, on the same days: the bar no bot moves without
 * (SUPA-367). The runner score decides. Two things fail it whatever the score, because either can raise one: code that
 * threw, and more helpers started past a bot's daily limit. Parts and known failures that are lower are named, not judged.
 */
import { PARTS } from "./score.mjs";

const playsOf = (result) => [...result.days, ...result.scenarios];
const pastLimit = (result) => playsOf(result).reduce((sum, day) => sum + day.pastLimit, 0);
const one = (value) => value.toFixed(1);
/** Lower by enough to show in the report. */
const lower = (now, then) => Number(one(now)) < Number(one(then));

export function verdictOf(result, before) {
  const flaws = playsOf(result).flatMap((day) => day.flaws);
  const past = { now: pastLimit(result), was: pastLimit(before) };
  const why = [
    ...(lower(result.score, before.score) ? [`it scores ${one(result.score)}, the box coordinator ${one(before.score)}`] : []),
    ...(past.now > past.was ? [`it started ${past.now} helpers past a daily limit, the box coordinator ${past.was}`] : []),
    ...(flaws.length ? [`its code threw ${flaws.length} times, first: ${flaws[0].split("\n").slice(0, 2).join(" ").slice(0, 300)}`] : []),
  ];
  const parts = Object.entries(PARTS).filter(([key, { points }]) => lower(result.parts[key] * points, before.parts[key] * points)).map(([, { name }]) => name);
  const scenarios = result.scenarios.filter(({ name, score }) => lower(score, before.scenarios.find((each) => each.name === name)?.score ?? 0)).map(({ name }) => name);
  return { ok: why.length === 0, why, lower: { parts, scenarios } };
}

export function verdictWords({ orchestrator, verdict: { ok, why, lower: { parts, scenarios } } }) {
  const named = [...parts.map((name) => `"${name}"`), ...scenarios];
  return [
    `${orchestrator}, beside the box coordinator ("was"): ${ok ? "no lower" : `NOT good enough: ${why.join("; ")}`}.`,
    ...(named.length ? [`Lower in: ${named.join(", ")}.`] : []), "",
  ];
}
