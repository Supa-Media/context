/**
 * A project's lifecycle (Seyi, 2026-12-07; doc projects/project-lifecycle/about.md in @supa): the steps a
 * project goes through, written in a `lifecycle.csv` beside its front note. Each row is one step: its id,
 * its name, its type (blocking steps go one at a time in order; neighbouring verification steps run side
 * by side), who owns it, who approves it, a template, what "done" means and a prompt for agents. A
 * project's own copy also says where each step stands (`state`, `by`, `at`, `link`).
 *
 * This file only reads: the panel's Status section and the row's step word are drawn from it. Moving a
 * step is the gateway's (scope pending with Steve Jobs). Mock-only until then (`lifecycleLook`).
 */

import { parseCsvRecords } from "@context/shared/src/sheetCsv.cjs";

export type StepType = "blocking" | "verification";
export type StepState = "waiting" | "active" | "done" | "skipped" | "blocked";

export interface LifecycleStep {
  readonly id: string;
  readonly step: string;
  readonly type: StepType;
  readonly owner: string;
  readonly approvers: readonly string[];
  readonly template: string;
  readonly doneWhen: string;
  readonly prompt: string;
  readonly state: StepState;
  readonly by: string;
  readonly at: string;
  readonly link: string;
}

export const LIFECYCLE_FILE = "lifecycle.csv";

/** Where a project's lifecycle is: beside its front note, in its own folder. Null for a one-note project. */
export function lifecyclePathOf(projectPath: string, kind: "folder" | "note"): string | null {
  if (kind !== "folder") return null;
  return `${projectPath.replace(/\/+$/, "")}/${LIFECYCLE_FILE}`;
}

const STATES: ReadonlySet<string> = new Set(["waiting", "active", "done", "skipped", "blocked"]);

/** The steps a lifecycle.csv holds, in its row order; rows with no id or step are left out. */
export function parseLifecycle(text: string): LifecycleStep[] {
  const { records } = parseCsvRecords(text);
  if (records.length === 0) return [];
  const head = records[0]!.cells.map((cell) => cell.trim().toLowerCase());
  const col = (cells: readonly string[], name: string) => {
    const at = head.indexOf(name);
    return at < 0 ? "" : (cells[at] ?? "").trim();
  };
  return records.slice(1).flatMap(({ cells }) => {
    const id = col(cells, "id");
    const step = col(cells, "step");
    if (id === "" || step === "") return [];
    const state = col(cells, "state").toLowerCase();
    return [
      {
        id,
        step,
        type: col(cells, "type").toLowerCase() === "verification" ? "verification" : "blocking",
        owner: col(cells, "owner"),
        approvers: col(cells, "approvers")
          .split(";")
          .map((each) => each.trim())
          .filter((each) => each !== ""),
        template: col(cells, "template"),
        doneWhen: col(cells, "done when"),
        prompt: col(cells, "prompt"),
        state: (STATES.has(state) ? state : "waiting") as StepState,
        by: col(cells, "by"),
        at: col(cells, "at"),
        link: col(cells, "link"),
      },
    ];
  });
}

const closed = (step: LifecycleStep) => step.state === "done" || step.state === "skipped";

/**
 * The steps open now: the first step not done, and, when it is a verification step, the verification
 * steps right after it (they run side by side). Empty once every step is done or skipped.
 */
export function currentSteps(steps: readonly LifecycleStep[]): LifecycleStep[] {
  const first = steps.findIndex((step) => !closed(step));
  if (first < 0) return [];
  const head = steps[first]!;
  if (head.type !== "verification") return [head];
  const run: LifecycleStep[] = [];
  for (const step of steps.slice(first)) {
    if (step.type !== "verification") break;
    if (!closed(step)) run.push(step);
  }
  return run;
}

/** Steps done or skipped, out of all of them: the percent a lifecycle gives a project. */
export function stepsDone(steps: readonly LifecycleStep[]): { done: number; total: number } {
  return { done: steps.filter(closed).length, total: steps.length };
}

/** Who has said yes on an approval step, read from its link ("Steve Jobs approved; Seyi waiting"). */
export function approvedBy(step: LifecycleStep): string[] {
  return step.approvers.filter((who) => new RegExp(`${escape(who)}\\s+approved`, "i").test(step.link));
}

const escape = (words: string) => words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The one line that says where the project stands: what stops it ("blocked"), whose answer it waits on
 * ("waiting"), or what is moving ("moving"). Null when every step is done.
 */
export function blockingLine(steps: readonly LifecycleStep[]): { kind: "blocked" | "waiting" | "moving"; words: string } | null {
  const open = currentSteps(steps);
  if (open.length === 0) return null;
  const head = open[0]!;
  if (head.state === "blocked") return { kind: "blocked", words: `Blocked at ${lower(head.step)}${head.link === "" ? "" : `: ${head.link}`}` };
  if (head.approvers.length > 0) {
    const yes = approvedBy(head);
    const waiting = head.approvers.filter((who) => !yes.includes(who));
    if (waiting.length > 0) return { kind: "waiting", words: `Waiting on ${joinNames(waiting)} to approve ${lower(head.step.replace(/^approve\s+/i, ""))}` };
  }
  if (head.owner === "") return { kind: "waiting", words: `${head.step} has no owner` };
  if (open.length > 1) return { kind: "moving", words: `Now: ${open.map((step) => `${lower(step.step)} (${step.owner})`).join(" and ")}, side by side` };
  return { kind: "moving", words: `Now: ${lower(head.step)} with ${head.owner}` };
}

/** The words of a step's line in the Status section. */
export function stepLine(step: LifecycleStep): string {
  if (step.state === "done") return step.by === "" ? `${step.step} · done` : `${step.step} · ${step.by}`;
  if (step.state === "skipped") return `${step.step} · skipped`;
  return step.step;
}

/** Lower-cases a step's first letter for the middle of a sentence; an acronym (QA, UX) keeps its case. */
const lower = (words: string) => (words === "" || /^[A-Z]{2}/.test(words) ? words : words[0]!.toLowerCase() + words.slice(1));

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
