/**
 * What the panel says about a reading and a target, and how a target is taken apart to be edited and put back as it is
 * written in the notes. Pure.
 */
import { leadingNumber } from "../../files/folderPage/areas/readings";
import { splitTarget } from "../../files/folderPage/areas/areaMetric";
import type { OrgEdit } from "../edits";
import type { OrgMetric } from "../model";
import { hasNumber, type Reading } from "../readingWords";

/** The number now, or in words why there is none. */
export function nowSaid(reading: Reading): string {
  if (hasNumber(reading)) return reading!.value!.trim();
  if (reading?.status === "loading") return "Reading it now";
  return reading?.status === "hidden" ? "Not shared with you" : "No reading";
}

/** "Last read 2h ago", from whichever part of the reading says when; "" when none does. */
export function lastReadSaid(reading: Reading): string {
  if (!hasNumber(reading)) return "";
  const when = /(?:^| · )(?:last row|read) (.+)$/.exec(reading!.source)?.[1] ?? reading!.date.trim();
  return when === "" ? "" : `Last read ${when}`;
}

/** What is asked of whoever runs an area whose metric is off its target: plain, and about the one number. */
export const planAsked = (metric: OrgMetric, reading: Reading): string =>
  `${metric.name} is off target. It reads ${nowSaid(reading)} and the target is ${metric.target ?? "not set"}. Please send a short plan for getting it there.`;

export type Way = "least" | "most";
export interface TargetParts {
  readonly way: Way;
  /** The bar alone, as written: `$600`, `4 h`. */
  readonly bar: string;
  /** Its ending, kept as it is: ` by Dec 31`. */
  readonly by: string;
}

export function targetParts(target: string | null): TargetParts {
  const { mode, value } = splitTarget(target);
  const by = /\s+by\s+.+$/i.exec(value)?.[0] ?? "";
  return { way: mode === "under" ? "most" : "least", bar: value.slice(0, value.length - by.length).trim(), by };
}

/** The target to write, or undefined where nothing about it changed: one written `under 2 days` stays as somebody wrote it. */
export function targetWritten(was: string | null, now: TargetParts): string | null | undefined {
  const before = targetParts(was);
  const bar = now.bar.trim();
  if (bar === before.bar && (now.way === before.way || bar === "")) return undefined;
  return bar === "" ? null : `at ${now.way} ${bar}${now.by}`;
}

/** Why a target can't be read, or null. */
export const targetProblem = (bar: string): string | null => (bar.trim() === "" || leadingNumber(bar) !== null ? null : "Start it with a number, like 20 or $600.");

/** A metric is found by its name in a list that commas divide, so it can hold neither a comma nor the dot its target follows. */
export function metricNameProblem(name: string, others: readonly string[] = []): string | null {
  const said = name.trim();
  if (said === "") return "Give it a name.";
  if (/[,·]/.test(said)) return "Give it a name without a comma or a · in it.";
  return others.some((other) => other.trim().toLowerCase() === said.toLowerCase()) ? "Another metric already has this name." : null;
}

/** What a setup form changed, as the one edit Save makes; null when nothing did. Only a metric with a note of its own has more than a target. */
export interface SetupDraft extends TargetParts {
  readonly name: string;
  readonly short: string;
  readonly formula: string;
  readonly every: string;
}
export const setupDraft = (metric: OrgMetric): SetupDraft => ({ name: metric.name, short: metric.short, formula: metric.formula, every: metric.every, ...targetParts(metric.target) });
export function setupEdit(metric: OrgMetric, draft: SetupDraft): Extract<OrgEdit, { kind: "metric.set" }> | null {
  const target = targetWritten(metric.target, draft);
  const said = metric.note === null ? [] : (["name", "short", "formula", "every"] as const).map((key) => [key, draft[key].trim()] as const).filter(([key, value]) => value !== metric[key].trim());
  if (target === undefined && said.length === 0) return null;
  return { kind: "metric.set", id: metric.id, ...Object.fromEntries(said), ...(target === undefined ? {} : { target }) };
}
