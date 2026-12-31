/**
 * A task's own properties as a project list reads them: priority, owners,
 * tags and due. Pure — no React, no storage — and every one of them is a
 * frontmatter line anybody can write by hand:
 *
 *     priority: p1
 *     owner: [@sayo, Claude]
 *     tags: [kitchen, setup]
 *     due: 2026-10-03
 *     estimate: M
 *
 * - **Priority** is a fixed scale, like the three status groups: `p0` to
 *   `p4`, shown as P0 to P4 (Dev, 2026-12-08, replacing both the Urgent to
 *   Low words and a project's numeric rank). Anything else, a bare number
 *   included, is no priority rather than a guess.
 * - **Owner** may name several. One is still the usual case and still one
 *   line; a list is read in order, and the first is the one a row shows.
 * - **Tags** are free words; kinds of work (bug, feature) are tags.
 * - **Due** is a calendar day, never a time: it is read and shown in the
 *   reader's own calendar, so a task due Friday is due Friday everywhere.
 * - **Estimate** is how big the work is, a T-shirt size from XS to XXL
 *   (the owner, 2026-09-29), set by hand on a project and on a subtask
 *   alike: a project's is never summed from its subtasks'. Anything else is
 *   no estimate.
 *
 * See "Priority, tags, due and several owners" in
 * `docs/decisions/folder-lists.md`.
 */

import type { PropertyValue } from "../listBlock/model";
import { mergeTags } from "../../../../../mcp/src/lists/inlineTags.js";

export type Priority = 0 | 1 | 2 | 3 | 4;

const PRIORITY_WORDS: Readonly<Record<Priority, string>> = { 0: "P0", 1: "P1", 2: "P2", 3: "P3", 4: "P4" };
export const NO_PRIORITY = "No priority";

type Properties = Readonly<Record<string, PropertyValue>>;

function firstText(value: PropertyValue | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === "string" ? raw.trim() : "";
}

function words(value: PropertyValue | undefined, split: boolean): string[] {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? (split ? value.split(",") : [value]) : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const word = typeof item === "string" ? item.trim() : "";
    if (word === "" || seen.has(word.toLowerCase())) continue;
    seen.add(word.toLowerCase());
    out.push(word);
  }
  return out;
}

/** `p0`…`p4` in any case; null for none or anything else. */
export function priorityOf(properties: Properties): Priority | null {
  const match = /^p([0-4])$/i.exec(firstText(properties.priority));
  return match === null ? null : (Number(match[1]) as Priority);
}

/**
 * A project's own estimate of done, `percent: 80`, as a whole 0 to 100; null
 * when it says none ("unknown") or nothing. Words after the number, such as
 * "(unverified basis)", are allowed and dropped.
 */
export function percentOf(properties: Properties): number | null {
  const match = /^(\d{1,3})\s*%?(?:\s|$|\()/.exec(`${firstText(properties.percent)} `);
  if (match === null) return null;
  const value = Number(match[1]);
  return value > 100 ? null : value;
}

/** P0 to P4, or No priority. */
export function priorityWord(priority: Priority | null): string {
  return priority === null ? NO_PRIORITY : PRIORITY_WORDS[priority];
}

/** P0 first, no priority last. */
export function comparePriority(a: Priority | null, b: Priority | null): number {
  return (a ?? 5) - (b ?? 5);
}

/**
 * Who owns a task, in the order written, nobody twice. A single line is one
 * owner even with a comma in it: an owner line has always been one value, and
 * splitting it would turn a name into two strangers.
 */
export function ownersOf(properties: Properties): string[] {
  return words(properties.owner, false);
}

/** An `assignee:` that says there is none: the gateway's own words for it (`ownedProjects.js`). */
const NOBODY = /^(unassigned|nobody|none|tbd)$/i;

/** Whose turn a project is: its `assignee:` line's first name, or undefined where nobody has it. */
export function assigneeOf(properties: Properties): string | undefined {
  const [name] = words(properties.assignee, false);
  return name === undefined || NOBODY.test(name) ? undefined : name;
}

/**
 * Free words, as a list or one comma-separated line; each once. Only the
 * front matter's: this is what an edit of `tags:` starts from.
 */
export function tagsOf(properties: Properties): string[] {
  return words(properties.tags, true);
}

/** Every tag a note carries: its `tags:` and then the `#tags` written in its text. */
export function allTagsOf(note: { readonly properties: Properties; readonly inlineTags?: readonly string[] }): string[] {
  return mergeTags(tagsOf(note.properties), note.inlineTags ?? []) as string[];
}

export interface Due {
  readonly year: number;
  /** 1 to 12. */
  readonly month: number;
  readonly day: number;
}

/** `due: 2026-10-03` as a day of the calendar; null for anything that is not one. */
export function dueOf(properties: Properties): Due | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(firstText(properties.due));
  if (match === null) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return { year, month, day };
}

const DAY = 24 * 60 * 60 * 1000;

/**
 * Short: "Today", a weekday for the six days after it ("Fri"), and otherwise
 * the date ("Oct 3", with the year when it is not this one). A day already
 * gone is never a weekday, which would read as next week's.
 */
export function dueWord(due: Due, now: number): string {
  const date = new Date(due.year, due.month - 1, due.day);
  const today = new Date(now);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const days = Math.round((date.getTime() - start.getTime()) / DAY);
  if (days === 0) return "Today";
  if (days > 0 && days < 7) return date.toLocaleString("en-US", { weekday: "short" });
  const month = date.toLocaleString("en-US", { month: "short" });
  return date.getFullYear() === today.getFullYear() ? `${month} ${due.day}` : `${month} ${due.day}, ${due.year}`;
}


export const ESTIMATES = ["XS", "S", "M", "L", "XL", "XXL"] as const;
export type Estimate = (typeof ESTIMATES)[number];
export const NO_ESTIMATE = "No estimate";

/** What each size roughly means, said beside it wherever one is picked. */
export const ESTIMATE_HINTS: Readonly<Record<Estimate, string>> = {
  XS: "An hour or so",
  S: "Half a day",
  M: "A day or two",
  L: "About a week",
  XL: "Two weeks",
  XXL: "A month or more",
};

/** `estimate: m` in any case; null for none or anything that is not a size. */
export function estimateOf(properties: Properties): Estimate | null {
  const word = firstText(properties.estimate).toUpperCase();
  return ESTIMATES.find((size) => size === word) ?? null;
}

/** Local midnight of the day `ms` falls on. */
function startOfDay(ms: number): number {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** "today", "1 day ago", "N days ago", counted by calendar day; a time ahead is today. */
export function daysAgo(ms: number, now: number): string {
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / (24 * 60 * 60 * 1000));
  if (days <= 0) return "today";
  return days === 1 ? "1 day ago" : `${days} days ago`;
}
