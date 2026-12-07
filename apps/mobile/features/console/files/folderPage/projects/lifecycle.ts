/**
 * A project's lifecycle (Seyi, 2026-12-07; doc projects/project-lifecycle/about.md in @supa): the steps a
 * project goes through, written in a `lifecycle.csv` beside its front note. Each row is one step: its id,
 * its name, its type (blocking steps go one at a time in order; neighbouring verification steps run side
 * by side), who owns it, who approves it, a template, what "done" means and a prompt for agents. A
 * project's own copy also says where each step stands (`state`, `by`, `at`, `link`).
 *
 * There is no separate approve step (Seyi, 2026-12-07): a step's approvers sit on the step itself, the
 * project owner owns every step and gets its approvals, and the step is done once each approver approved.
 * Who has approved so far is the `approved` column (names separated by semicolons). The panel's Status
 * section is drawn from this file, for everyone (Dev2, 2026-12-07: Context ships with no flag held back), and Approve writes it back
 * (`approveStep`); agents edit the same file as any note.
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
  /** Approvers who have approved so far, from the `approved` column (or, in an older copy, "X approved" in `link`). */
  readonly approved: readonly string[];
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
  const head = headOf(records[0]!.cells);
  const col = (cells: readonly string[], name: string) => {
    const at = head.indexOf(name);
    return at < 0 ? "" : (cells[at] ?? "").trim();
  };
  return records.slice(1).flatMap(({ cells }) => {
    const id = col(cells, "id");
    const step = col(cells, "step");
    if (id === "" || step === "") return [];
    const state = col(cells, "state").toLowerCase();
    const approvers = names(col(cells, "approvers"));
    const link = col(cells, "link");
    const listed = names(col(cells, "approved"));
    return [
      {
        id,
        step,
        type: col(cells, "type").toLowerCase() === "verification" ? "verification" : "blocking",
        owner: col(cells, "owner"),
        approvers,
        template: col(cells, "template"),
        doneWhen: col(cells, "done when"),
        prompt: col(cells, "prompt"),
        state: (STATES.has(state) ? state : "waiting") as StepState,
        by: col(cells, "by"),
        at: col(cells, "at"),
        link,
        approved: approvers.filter((who) => listed.some((each) => sameName(each, who)) || new RegExp(`${escape(who)}\\s+approved`, "i").test(link)),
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

/** Who has approved the step so far. */
export function approvedBy(step: LifecycleStep): readonly string[] {
  return step.approved;
}

/** The approvers still to approve the step. */
export function waitingOn(step: LifecycleStep): string[] {
  return step.approvers.filter((who) => !step.approved.includes(who));
}

/** "Seyi", "@seyi" and "seyi" are one name: an approver is matched to the viewer by name or handle. */
export function sameName(a: string, b: string): boolean {
  const plain = (words: string) => words.trim().replace(/^@/, "").replace(/\s+/g, " ").toLowerCase();
  return plain(a) !== "" && plain(a) === plain(b);
}

const names = (cell: string) =>
  cell
    .split(";")
    .map((each) => each.trim())
    .filter((each) => each !== "");

/** A header row's names, lower-cased, without a sheet's ":type" suffix. */
const headOf = (cells: readonly string[]) => cells.map((cell) => cell.trim().toLowerCase().replace(/:[a-z]+$/, ""));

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
  // Every open step still owed an approval: side-by-side steps each name their own approvers.
  const owed = open.filter((step) => step.state !== "blocked" && waitingOn(step).length > 0);
  if (owed.length > 0) return { kind: "waiting", words: `Waiting on ${owed.map((step) => `${joinNames(waitingOn(step))} to approve ${approvesWhat(step.step)}`).join(" and ")}` };
  if (head.owner === "") return { kind: "waiting", words: `${head.step} has no owner` };
  if (open.length > 1) return { kind: "moving", words: `${open.map((step) => `${step.step} with ${step.owner === "" ? "no owner" : step.owner}`).join(" and ")}, side by side` };
  return { kind: "moving", words: `${head.step} with ${head.owner}` };
}

/** What an approver approves: "Write the brief" approves "the brief"; any other step by its own name. */
const approvesWhat = (step: string) => lower(step.replace(/^(write|approve)\s+/i, ""));

/**
 * The step word on a project's row: the open step's name, or the side-by-side ones joined with "+",
 * and how many of their approvals are in ("Write the brief · 1 of 2 approvals"). Null with no open step.
 */
export function rowStep(steps: readonly LifecycleStep[]): { kind: "blocked" | "waiting" | "moving"; words: string } | null {
  const open = currentSteps(steps);
  const line = blockingLine(steps);
  if (open.length === 0 || line === null) return null;
  const asked = open.reduce((sum, step) => sum + step.approvers.length, 0);
  const yes = open.reduce((sum, step) => sum + step.approved.length, 0);
  const words = open.map((step) => step.step).join(" + ") + (asked === 0 ? "" : ` · ${yes} of ${asked} approvals`);
  return { kind: line.kind, words };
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

/**
 * The file with one approval written in: `approver` (the name as the `approvers` column spells it) joins
 * the step's `approved` column, added at the end when the file has none. Once every approver approved,
 * the step is done (`by` says who approved, `at` is `at`) and the step or steps that open next become
 * active. Null when the step is not open, `approver` is not one of its approvers, or already approved.
 */
export function approveStep(text: string, stepId: string, approver: string, at: string): string | null {
  const { records } = parseCsvRecords(text);
  if (records.length === 0) return null;
  const head = headOf(records[0]!.cells);
  const rows = records.map((record) => [...record.cells]);
  if (!head.includes("approved")) {
    head.push("approved");
    rows[0]!.push("approved");
  }
  const width = head.length;
  for (const row of rows) while (row.length < width) row.push("");
  const at_ = (name: string) => head.indexOf(name);
  const steps = parseLifecycle(serialize(rows));
  const step = steps.find((each) => each.id === stepId);
  if (step === undefined || !currentSteps(steps).includes(step) || step.state === "blocked") return null;
  const name = step.approvers.find((each) => sameName(each, approver));
  if (name === undefined || step.approved.includes(name)) return null;
  const row = rows.find((cells, index) => index > 0 && (cells[at_("id")] ?? "").trim() === stepId)!;
  const approved = [...step.approved, name];
  row[at_("approved")] = approved.join("; ");
  if (approved.length === step.approvers.length) {
    row[at_("state")] = "done";
    if (at_("by") >= 0) row[at_("by")] = `approved by ${joinNames(approved)}`;
    if (at_("at") >= 0) row[at_("at")] = at;
    const next = currentSteps(parseLifecycle(serialize(rows)));
    for (const open of next) {
      const cells = rows.find((each, index) => index > 0 && (each[at_("id")] ?? "").trim() === open.id);
      if (cells !== undefined && open.state === "waiting") cells[at_("state")] = "active";
    }
  }
  return serialize(rows);
}

/** "2026-12-07 12:17 PM ET": how a lifecycle.csv writes a time, in Eastern time. */
export function lifecycleAt(when: Date): string {
  const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", ...options }).format(when);
  const [month, day, year] = part({ year: "numeric", month: "2-digit", day: "2-digit" }).split("/");
  return `${year}-${month}-${day} ${part({ hour: "numeric", minute: "2-digit" })} ET`;
}

function serialize(rows: readonly (readonly string[])[]): string {
  const cell = (value: string) => (/[",\n\r]|^\s|\s$/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  return `${rows.map((cells) => cells.map(cell).join(",")).join("\n")}\n`;
}
