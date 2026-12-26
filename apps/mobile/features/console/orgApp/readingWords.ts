/**
 * How a metric stands, and its number as short as it goes: `20/100`, `14.1/4 h`, `$919/600`. The reading is the Areas
 * page's own (`headlineOf`), so the two pages never say two things about one metric. Pure.
 */
import type { Headline } from "../files/folderPage/areas/headline";
import { alongOf } from "../files/folderPage/areas/verdict";
import type { OrgMetric } from "./model";

/** On target; off it; no reading yet (or still being read, or not shared); a reading with nothing to judge it by. */
export type Standing = "good" | "off" | "none" | "free";
export type Reading = Headline | null;

export const STANDING_WORDS: Readonly<Record<Standing, string>> = { good: "On target", off: "Off target", none: "No reading", free: "No target set" };

export const hasNumber = (reading: Reading): boolean => reading !== null && reading.status === "ok" && reading.value !== null && /\d/.test(reading.value);

export function standingOf(reading: Reading): Standing {
  if (!hasNumber(reading)) return "none";
  return reading!.verdict === null ? "free" : reading!.verdict.good ? "good" : "off";
}

/** The bar in a target as written, without its direction or date: `at least 100 by Dec 31` is `100`. */
export const barOf = (target: string): string =>
  target.replace(/\s+by\s+.+$/i, "").replace(/^\s*(under|below|less than|at most|up to|over|above|more than|at least|<=|>=|<|>|≤|≥)\s*/i, "").replace(/\s+or\s+(more|less|better)\s*$/i, "").trim();

/** The number now, and what follows it: `["20", "/100"]`, `["14.1", "/4 h"]`. A unit both share is said once. */
export function numberWords(reading: Reading, metric: OrgMetric): readonly [now: string, goal: string] {
  if (!hasNumber(reading)) return ["", ""];
  const value = reading!.value!.trim();
  if (metric.target === null) return [value, ""];
  const bar = barOf(metric.target);
  if (!/\d/.test(bar)) return [value, ""];
  const unit = /\s?[a-z%]+$/i.exec(bar)?.[0].trim() ?? "";
  const same = unit !== "" && value.toLowerCase().endsWith(unit.toLowerCase());
  const sign = /^[^\d.-]+/.exec(bar)?.[0] ?? "";
  return [same ? value.slice(0, -unit.length).trimEnd() : value, `/${sign !== "" && value.replace(/^-/, "").startsWith(sign) ? bar.slice(sign.length) : bar}`];
}

/** The room to keep for a number that is not here yet: about as long as its target, or a number of four digits. */
export function likelyNumber(metric: OrgMetric): readonly [now: string, goal: string] {
  const bar = metric.target === null ? "" : barOf(metric.target);
  return /\d/.test(bar) ? [bar.replace(/\s?[a-z%]+$/i, "").replace(/\d/g, "0"), `/${bar.replace(/^[^\d.-]+/, "")}`] : ["0,000", ""];
}

/** How far a number has come to its target, 0 to 1. On target is all the way; nothing short of it quite looks full. */
export function along(reading: Reading, metric: OrgMetric, now: number = Date.now()): number {
  const standing = standingOf(reading);
  if (standing === "good") return 1;
  if (standing !== "off" || metric.target === null) return 0;
  return Math.max(0, Math.min(0.94, alongOf(reading!.value, metric.target, now) ?? 0));
}

export const shortName = (metric: OrgMetric): string => metric.short.trim() || metric.name;

/** `at least 100`; a target written with no direction reads as it is written. */
export const targetSaid = (metric: OrgMetric): string => (metric.target === null ? "No target" : metric.target);

/** Everything a screen reader needs from a pill: "Growth, off target. New actives, 8, target at least 10". */
export const readingLabel = (name: string, metric: OrgMetric | undefined, reading: Reading): string =>
  metric === undefined ? `${name}, no metric yet` : `${name}, ${STANDING_WORDS[standingOf(reading)].toLowerCase()}. ${metric.name}${hasNumber(reading) ? `, ${reading!.value}` : ""}${metric.target === null ? "" : `, target ${metric.target}`}`;

/** How long something has waited: "33 hours", "4 days". */
export function waitedWords(since: number, now: number): string {
  const hours = Math.max(0, (now - since) / 3_600_000);
  if (hours < 1) return "under an hour";
  const [n, word] = hours < 48 ? [Math.round(hours), "hour"] : [Math.round(hours / 24), "day"];
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

export const counted = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
