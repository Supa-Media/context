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
    const why = reasonOf(blocked);
    return { tone: "blocked", words: `Blocked: ${why === "" ? lower(blocked.step) : why}` };
  }
  const head = open[0]!;
  if (head.state === "parked") {
    const why = reasonOf(head);
    return { tone: "waiting", words: `Parked: ${why === "" ? lower(head.step) : why}` };
  }
  const owed = open.flatMap((step) => waitingOn(step));
  if (owed.length > 0) return { tone: "waiting", words: `Waiting on ${joinNames([...new Set(owed)])}` };
  if (head.owner === "") return { tone: "waiting", words: "Waiting on an owner" };
  return { tone: "ok", words: "On track" };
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

/** The first letter lower-cased for the middle of a sentence; an acronym (QA, UX) keeps its case. */
const lower = (words: string) => (words === "" || /^[A-Z]{2}/.test(words) ? words : words[0]!.toLowerCase() + words.slice(1));

/** "Ada", "Ada and Grace", "Ada, Bo and Grace". */
function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
