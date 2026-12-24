/**
 * A project card's status words and step track (the Projects redesign, the approved "Projects" lanes mock): what the
 * card's bottom line says, and which steps its track draws. Both are read from the project's own lifecycle.csv
 * (`lifecycle.ts`), and say why: "On track", "Waiting on Ada and Grace", "Blocked: no crane quote", "Parked: ...",
 * "Waiting on an owner", "Done", or "Not started" for a project with no lifecycle of its own. Never a bare "In progress".
 */

import type { StatusTone } from "../../../../design/components/StatusWords";
import { currentSteps, reasonOf, waitingOn, type LifecycleStep } from "./lifecycle";

/** Closed steps drawn before the open run, and the steps after the last open one. */
const BEFORE = 2;
const AFTER = 1;
/** A project with no lifecycle of its own draws the first steps of the nearest one, muted. */
const TEMPLATE_STEPS = 3;

/**
 * The status words and tone of a card. `steps` is the project's own lifecycle (null when it has none of its own); `done`
 * is the card's Done column or a done status, which wins.
 */
export function cardStatus(steps: readonly LifecycleStep[] | null, done: boolean): { tone: StatusTone; words: string } {
  if (done) return { tone: "done", words: "Done" };
  if (steps === null || steps.length === 0) return { tone: "quiet", words: "Not started" };
  const open = currentSteps(steps);
  if (open.length === 0) return { tone: "done", words: "Done" };
  const blocked = open.find((step) => step.state === "blocked");
  if (blocked !== undefined) {
    const why = shortReason(reasonOf(blocked));
    return { tone: "blocked", words: `Blocked: ${why === "" ? lower(blocked.step) : why}` };
  }
  const head = open[0]!;
  if (head.state === "parked") {
    const why = shortReason(reasonOf(head));
    return { tone: "waiting", words: `Parked: ${why === "" ? lower(head.step) : why}` };
  }
  const owed = open.flatMap((step) => waitingOn(step));
  if (owed.length > 0) return { tone: "waiting", words: `Waiting on ${joinNames([...new Set(owed)])}` };
  if (head.owner === "") return { tone: "waiting", words: "Waiting on an owner" };
  return { tone: "track", words: "On track" };
}

/**
 * The steps a card's track draws and which of them are the current ones. Own copy: up to two closed steps before the
 * first open one, every open step, and one step after the last. A folder's copy (not the project's own): its first three
 * steps, none current. With every step closed, the last three, none current.
 */
export function cardTrack(steps: readonly LifecycleStep[] | null, own: boolean): { steps: readonly LifecycleStep[]; current: ReadonlySet<string> } {
  if (steps === null || steps.length === 0) return { steps: [], current: new Set() };
  if (!own) return { steps: steps.slice(0, TEMPLATE_STEPS), current: new Set() };
  const open = currentSteps(steps);
  if (open.length === 0) return { steps: steps.slice(-TEMPLATE_STEPS), current: new Set() };
  const ids = new Set(open.map((step) => step.id));
  let first = -1;
  let last = -1;
  steps.forEach((step, at) => {
    if (!ids.has(step.id)) return;
    if (first < 0) first = at;
    last = at;
  });
  return {
    steps: steps.slice(Math.max(0, first - BEFORE), Math.min(steps.length, last + AFTER + 1)),
    current: ids,
  };
}

/** The most a status's reason says on a row or card; the panel shows the step's whole note. */
export const REASON_MAX = 60;

/**
 * A step's note as a row's reason (Dev2, 2026-12-17: rows showed whole notes full of links and ids, and ran across the
 * side panel): its first sentence, a pull request link as "#766", a run link as "CI run", any other link as its host, no
 * "Blocked:" or "Parked:" of its own (the words already say it), and at most `REASON_MAX` characters.
 */
export function shortReason(note: string): string {
  let said: string = note
    .replace(/https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/(?:pull|issues)\/(\d+)[^\s;,)]*/gi, "#$1")
    .replace(/https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/actions\/runs\/\d+[^\s;,)]*/gi, "CI run")
    .replace(/https?:\/\/(?:www\.)?([^/\s;,)]+)[^\s;,)]*/gi, "$1")
    // A path says its file; an ISO time, a long run or commit number and a "(…)" aside are detail the panel keeps.
    .replace(/(?:[\w.-]+\/)+([\w.-]+)/g, "$1")
    .replace(/\b\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?\b/g, "")
    .replace(/\s*\b\d{8,}\b/g, "")
    .replace(/\s*\([^()]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  // A leading "Ada 7:48 AM ET Dec 9 via Bo," says who and when, not why.
  said = said.replace(/^(?:[A-Z][\w-]*\s+){0,2}\d{1,2}:\d{2}\s*[AP]M(?:\s+[A-Z]{2,3})?(?:\s+[A-Z][a-z]{2}\s+\d{1,2})?(?:\s+via\s+[\w-]+(?:\s+[\w-]+)?)?\s*[,:]\s*/, "");
  said = said.replace(/\s*\b\d{1,2}:\d{2}\s*[AP]M(?:\s+[A-Z]{2,3})?(?:\s+[A-Z][a-z]{2}\s+\d{1,2}\b)?/g, "").trim();
  // "… Blocked on the staff run: …" names the cause after "blocked on"; the sentences before it are status.
  const on = /\bblocked on\s+/i.exec(said);
  if (on !== null && on.index > 0) said = said.slice(on.index + on[0].length);
  // A run link beside the word "run" says it once: "Run failed CI run" reads "CI run failed".
  said = said.replace(/\brun\b(.*?)\s*\bCI run\b/i, "CI run$1");
  while (/^(blocked|parked|waiting)\s*:\s*/i.test(said)) said = said.replace(/^(blocked|parked|waiting)\s*:\s*/i, "");
  // The first sentence: a full stop, then a space and a capital or digit.
  const end = said.search(/[.!?](?=\s+[A-Z0-9])/);
  if (end > 0) said = said.slice(0, end);
  said = said.replace(/\s*;\s*/g, ", ").replace(/[\s,.;:]+$/, "");
  // A time taken out can leave its word behind: "has run since".
  said = said.replace(/\s+(?:since|at|on|by|until|from)$/i, "");
  if (said.length <= REASON_MAX) return said;
  const cut = said.slice(0, REASON_MAX - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > REASON_MAX / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:(]+$/, "")}…`;
}

/** The first letter lower-cased for the middle of a sentence; an acronym (QA, UX) keeps its case. */
const lower = (words: string) => (words === "" || /^[A-Z]{2}/.test(words) ? words : words[0]!.toLowerCase() + words.slice(1));

/** "Ada", "Ada and Grace", "Ada, Bo and Grace". */
function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
