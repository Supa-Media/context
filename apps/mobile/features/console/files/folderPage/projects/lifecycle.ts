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

import { lifecycleGraph, marker, reviewEvidence } from "@context/shared/src/lifecycleGraph.cjs";
import { parseCsvRecords } from "@context/shared/src/sheetCsv.cjs";

import { isHistoricalBrief, normalizeLifecycleState, skippedLifecycleReason, splitLifecycleApprovers, type LifecycleCellState } from "@context/shared/src/lifecycleCells.cjs";

export type StepType = "blocking" | "verification" | "work" | "review" | "decision";
export type StepState = LifecycleCellState | "ready" | "pending" | "cancelled";

export interface LifecycleStep {
  readonly id: string;
  readonly step: string;
  readonly type: StepType;
  readonly owner: string;
  /** Present only on dependency-based sheets, even on a root step. */
  readonly depends_on?: string;
  readonly blocked_by?: string;
  readonly builder?: string;
  readonly waitingOn?: string;
  readonly fyi?: readonly string[];
  readonly selfReview?: readonly string[];
  readonly approvers: readonly string[];
  readonly template: string;
  readonly doneWhen: string;
  readonly prompt: string;
  readonly state: StepState;
  readonly by: string;
  readonly at: string;
  readonly estimateMinutes?: number;
  readonly link: string;
  /** Approvers who have approved so far, from the `approved` column (or, in an older copy, "X approved" in `link`). */
  readonly approved: readonly string[];
  /** Why the step was skipped or parked or what blocks it, from the `note` column (or, in an older copy, the `link`). */
  readonly note: string;
  /** When the step is due, as the `due` column writes it in Eastern time ("2026-12-09 6:00 PM ET"); empty for none. */
  readonly due: string;
}

export const LIFECYCLE_FILE = "lifecycle.csv";

/**
 * Where a project's own lifecycle is: beside its front note, in its own folder; for a one-note project
 * (`projects/x.md`), beside the note as `projects/x.lifecycle.csv`, so it never lands on the shared file
 * that covers the whole folder (SUPA-191 fix 2, 2026-12-09).
 */
export function lifecyclePathOf(projectPath: string, kind: "folder" | "note"): string {
  const path = projectPath.replace(/\/+$/, "");
  if (kind === "folder") return `${path}/${LIFECYCLE_FILE}`;
  return `${path.replace(/\.[^./]+$/, "")}.${LIFECYCLE_FILE}`;
}

/**
 * Where a project's lifecycle is looked for, nearest first (SUPA-191 fix 2, 2026-12-09): its own copy, then
 * the `lifecycle.csv` of each folder above it, up to the workspace's top. A project kept under `archive/`, or in a
 * folder whose name starts with `_` (`_templates/`), gets only its own copy, as the gateway's `projectPlace`
 * hands those no id: an archived or template project is not started from the folder's steps.
 */
export function lifecycleCandidates(projectPath: string, kind: "folder" | "note"): string[] {
  const own = lifecyclePathOf(projectPath, kind);
  const parts = projectPath.replace(/\/+$/, "").split("/");
  if (parts[0]?.toLowerCase() === "archive" || parts.some((part) => part.startsWith("_"))) return [own];
  const above: string[] = [];
  for (let depth = parts.length - 1; depth >= 0; depth -= 1) above.push([...parts.slice(0, depth), LIFECYCLE_FILE].join("/"));
  return [own, ...above];
}

const usesDependencies = (head: readonly string[]) => head.includes("blocked_by") && head.includes("assignee") && head.includes("evidence");

/** The steps a lifecycle.csv holds, in its row order; rows with no id or step are left out. */
export function parseLifecycle(text: string): LifecycleStep[] {
  const { records } = parseCsvRecords(text);
  if (records.length === 0) return [];
  const head = headOf(records[0]!.cells);
  const graph = usesDependencies(head);
  const col = (cells: readonly string[], name: string) => {
    const at = head.indexOf(name);
    return at < 0 ? "" : (cells[at] ?? "").trim();
  };
  const steps = records.slice(1).flatMap(({ cells }): LifecycleStep[] => {
    const id = col(cells, "id");
    const step = col(cells, "step");
    if (id === "" || step === "") return [];
    const stateCell = col(cells, "state");
    const blocked = graph ? col(cells, "blocked_by") : "";
    const kind = col(cells, "type").toLowerCase();
    const raw = stateCell.toLowerCase() || "pending";
    const normalized = graph && (raw === "ready" || raw === "pending" || raw === "cancelled") ? raw : normalizeLifecycleState(stateCell);
    const state = blocked && !["done", "skipped", "cancelled", "parked"].includes(normalized) ? "blocked" : normalized;
    const { approvers, fyi, selfReview } = splitLifecycleApprovers(col(cells, "approvers"), col(cells, "fyi"));
    const link = graph ? reviewEvidence(col(cells, "evidence")) : col(cells, "link");
    const listed = names(col(cells, "approved"));
    return [
      {
        id,
        step,
        type: graph ? (kind === "review" || kind === "decision" ? kind : "work") : kind === "verification" ? "verification" : "blocking",
        owner: col(cells, graph ? "assignee" : "owner"),
        ...(graph ? { depends_on: col(cells, "depends_on"), blocked_by: blocked } : {}),
        builder: col(cells, "builder"),
        waitingOn: col(cells, "waiting_on"),
        approvers,
        fyi,
        selfReview,
        template: col(cells, "template"),
        doneWhen: col(cells, graph ? "done_when" : "done when"),
        prompt: col(cells, graph ? "instructions" : "prompt"),
        state,
        by: col(cells, "by"),
        at: col(cells, "at"),
        ...(col(cells, "estimate_min") ? { estimateMinutes: Number(col(cells, "estimate_min")) } : {}),
        link,
        note: blocked || col(cells, "note") || skippedLifecycleReason(stateCell),
        due: col(cells, "due"),
        approved: state === "historical" ? [] : approvers.filter((who) => listed.some((each) => sameName(each, who)) || new RegExp(`${escape(who)}\\s+approved`, "i").test(link)),
      },
    ];
  });
  return steps.map((step) => step.state !== "historical" || isHistoricalBrief(step, steps)
    ? step
    : { ...step, state: "waiting" });
}

export const projectPause = (status: string): "parked" | "deferred" | "backlog" | null => {
  const value = status.trim().toLowerCase();
  return value === "parked" || value === "deferred" || value === "backlog" ? value : null;
};

export const repairOwner = (step: LifecycleStep): string => step.builder?.trim() || step.owner;

export const isClosedStep = (step: LifecycleStep): boolean => step.state === "done" || step.state === "skipped" || step.state === "historical" || step.state === "cancelled";

/** Status words in `about.md` that override lifecycle.csv derivation (Steve Jobs, t_iict, 2026-12-19). */
const MANUAL_STATUS_OVERRIDES = new Set(["parked", "canceled", "finished", "backlog"]);
/** Verification steps checked for the `verifying` derived status. */
const VERIFY_STEP_IDS = new Set(["ux", "qa", "live"]);

/**
 * Derive a project's canonical status from its own `lifecycle.csv` steps (Steve Jobs, t_iict, 2026-12-19):
 * - Explicit finished, backlog, parked and canceled decisions take precedence over stale rows.
 * - With no own lifecycle rows, falls back to `aboutStatus`.
 * - Every row `done` or `skipped` (or `historical`) -> `"finished"`.
 * - The `code` step is `done` and a verify step (`ux`, `qa`, `live`) is not closed -> `"verifying"`.
 * - Any other row `active` or `done` -> `"in progress"`.
 * - No row started -> `"not started"`.
 * - A `blocked` or `waiting` row does not change the status; it stays on the `need attention` chip.
 */
export function deriveProjectStatus(steps: readonly LifecycleStep[] | null, aboutStatus: string): string {
  const manual = aboutStatus.trim().toLowerCase();
  if (MANUAL_STATUS_OVERRIDES.has(manual)) return manual;
  if (steps === null || steps.length === 0) return aboutStatus;
  if (steps.every((step) => isClosedStep(step))) return "finished";
  const codeStep = steps.find((step) => step.id.trim().toLowerCase() === "code");
  if (
    codeStep?.state === "done" &&
    steps.some((step) => VERIFY_STEP_IDS.has(step.id.trim().toLowerCase()) && !isClosedStep(step))
  ) {
    return "verifying";
  }
  if (steps.some((step) => step.state === "active" || step.state === "done")) return "in progress";
  return "not started";
}

/**
 * The steps open now: the first step not done, and, when it is a verification step, the verification
 * steps right after it (they run side by side). Empty once every step is closed. A parked step
 * (on hold on purpose, Steve Jobs, t_hjjd, 2026-12-09) holds the steps after it: a run stops at one.
 */
export function currentSteps(steps: readonly LifecycleStep[]): LifecycleStep[] {
  if (steps[0]?.depends_on !== undefined) {
    const { eligible, problem } = lifecycleGraph(steps);
    const ready = steps.filter(step => eligible.has(step.id));
    if (ready.length) return ready;
    // A fully stopped project must still explain its blocker on the board.
    const held = steps.filter(step => !isClosedStep(step));
    if (!held.length) return [];
    const blocker = held.find(step => step.state === "blocked" || step.state === "parked");
    return blocker && !problem ? [blocker] : [{ ...held[0]!, state: "blocked", note: problem || "Check dependencies" }];
  }
  const first = steps.findIndex((step) => !isClosedStep(step));
  if (first < 0) return [];
  const head = steps[first]!;
  if (head.type !== "verification" || head.state === "parked") return [head];
  const run: LifecycleStep[] = [];
  for (const step of steps.slice(first)) {
    if (step.type !== "verification" || (step.state === "parked" && run.length > 0)) break;
    if (!isClosedStep(step)) run.push(step);
  }
  return run;
}

/** Closed steps out of all steps: the percent a lifecycle gives a project. */
export function stepsDone(steps: readonly LifecycleStep[]): { done: number; total: number } {
  return { done: steps.filter(isClosedStep).length, total: steps.length };
}

/** Who has approved the step so far. */
export function approvedBy(step: LifecycleStep): readonly string[] {
  return step.approved;
}

/** The approvers still to approve the step. */
export function waitingOn(step: LifecycleStep): string[] {
  return canApprove(step) && externalHold(step) === "" ? step.approvers.filter((who) => !step.approved.includes(who)) : [];
}

export function canApprove(step: LifecycleStep): boolean {
  return !isClosedStep(step) && step.state !== "blocked" && step.state !== "parked" && step.state !== "failed";
}

export function externalHold(step: LifecycleStep): string {
  const hold = step.waitingOn ?? "";
  const owner = step.state === "failed" ? repairOwner(step) : step.owner;
  return names(owner).some((name) => sameName(name, hold)) ? "" : hold;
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
  const stopped = open.filter((step) => step.state === "blocked" || step.state === "failed");
  if (stopped.length > 0) {
    return { kind: "blocked", words: stopped.map((step) => {
      const why = reasonOf(step);
      const hold = externalHold(step);
      return step.state === "failed"
        ? `${trackLabel(step).words}${why === "" ? "" : ` · ${why}`}`
        : `Blocked at ${lower(step.step)}${why === "" ? "" : `: ${why}`}${hold === "" ? "" : ` · waiting on ${hold}`}`;
    }).join(" + ") };
  }
  // Parked on purpose: nothing is owed, so it reads as a paused word (amber), with why.
  if (head.state === "parked") {
    const why = reasonOf(head);
    return { kind: "waiting", words: `Parked at ${lower(head.step)}${why === "" ? "" : `: ${why}`}` };
  }
  const held = open.filter((step) => externalHold(step) !== "");
  if (held.length > 0) return { kind: "waiting", words: `Waiting on ${held.map((step) => `${externalHold(step)} for ${approvesWhat(step.step)}`).join(" and ")}` };
  // Every open step still owed an approval: side-by-side steps each name their own approvers.
  const owed = open.filter((step) => step.state !== "blocked" && waitingOn(step).length > 0);
  if (owed.length > 0) return { kind: "waiting", words: `Waiting on ${owed.map((step) => `${joinNames(waitingOn(step))} to approve ${approvesWhat(step.step)}`).join(" and ")}` };
  if (head.owner === "") return { kind: "waiting", words: `${head.step} has no owner` };
  if (open.length > 1) return { kind: "moving", words: `${open.map((step) => `${step.step} with ${step.owner === "" ? "no owner" : step.owner}`).join(" and ")}, side by side` };
  return { kind: "moving", words: `${head.step} with ${head.owner}` };
}

/**
 * When a `due` cell falls, in milliseconds: "2026-12-09 6:00 PM ET" at that minute in New York; a bare day
 * ("2026-12-09") at the end of that day. Null when the cell is empty or not a time the panel can read.
 */
export function dueMs(due: string): number | null {
  const found = /^(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{1,2}):(\d{2})\s*([AP]M))?/i.exec(due.trim());
  if (found === null) return null;
  const [year, month, day] = [Number(found[1]), Number(found[2]), Number(found[3])];
  let hour = 23;
  let minute = 59;
  if (found[4] !== undefined) {
    hour = (Number(found[4]) % 12) + (found[6]!.toUpperCase() === "PM" ? 12 : 0);
    minute = Number(found[5]);
  }
  // The wall time read as UTC, then moved by New York's offset at that moment (EST or EDT).
  const asUtc = Date.UTC(year, month - 1, day, hour, minute);
  return asUtc - newYorkOffsetMs(asUtc);
}

/** New York's offset from UTC at `ms`, in milliseconds (-5 h in winter, -4 h in summer). */
function newYorkOffsetMs(ms: number): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? "0");
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute")) - ms;
}

/**
 * What a step line says about its due time (Steve Jobs, 2026-12-09, the UI/UX guide section 7): "due 6:00 PM ET Dec 9"
 * while there is time, "overdue" once an open step passes it, and nothing for a done or skipped step or one with no
 * date.
 */
export function dueWords(step: LifecycleStep, now: number): { words: string; overdue: boolean } | null {
  if (isClosedStep(step) || step.state === "parked" || step.due === "") return null;
  const at = dueMs(step.due);
  if (at === null) return { words: `due ${step.due}`, overdue: false };
  if (now > at) return { words: "overdue", overdue: true };
  const found = /^(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{1,2}:\d{2}\s*[AP]M))?/i.exec(step.due.trim())!;
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(found[2]) - 1] ?? "";
  const day = `${month} ${Number(found[3])}`;
  return { words: found[4] === undefined ? `due ${day}` : `due ${found[4].toUpperCase().replace(/\s+/, " ")} ET ${day}`, overdue: false };
}

/**
 * How an open step reads on the step track (call 1, Sayo, 2026-12-08: the step track): its name, and what it needs
 * when it needs something, with the tone of its pencil mark. "Write the brief: waiting on Ada and Grace" (amber),
 * "Code complete: blocked, no quote" (red), "UX review" (green, moving).
 */
export function trackLabel(step: LifecycleStep): { tone: "track" | "waiting" | "blocked"; words: string } {
  if (step.depends_on !== undefined && step.state === "waiting") return { tone: "waiting", words: step.step + " · requested" };
  if (step.state === "failed") {
    const builder = step.depends_on !== undefined ? "builder" : repairOwner(step);
    const hold = externalHold(step);
    return { tone: "blocked", words: `${step.step} failed${builder === "" ? "" : ` · back with ${builder}`}${hold === "" ? "" : ` · waiting on ${hold}`}` };
  }
  if (step.state === "blocked") {
    const why = reasonOf(step);
    return { tone: "blocked", words: `${step.step}: blocked${why === "" ? "" : `, ${why}`}` };
  }
  if (step.state === "parked") {
    const why = reasonOf(step);
    return { tone: "waiting", words: `${step.step}: parked${why === "" ? "" : `, ${why}`}` };
  }
  const hold = externalHold(step);
  if (hold !== "") return { tone: "waiting", words: `${step.step}: waiting on ${hold}` };
  const owed = waitingOn(step);
  if (owed.length > 0) return { tone: "waiting", words: `${step.step}: waiting on ${joinNames(owed)}` };
  if (step.owner === "") return { tone: "waiting", words: `${step.step}: no owner` };
  return { tone: "track", words: step.step };
}

/** Why a skipped, parked or blocked step is so: its `note`, else (an older copy, or an agent's hand edit) its `link`. */
export function reasonOf(step: LifecycleStep): string {
  return step.note !== "" ? step.note : step.link;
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
  // A parked step asks nobody: it says so, with why, and no approval count.
  if (open[0]!.state === "parked") return { kind: line.kind, words: trackLabel(open[0]!).words };
  if (open.some((step) => step.state === "failed" || externalHold(step) !== "")) return { kind: line.kind, words: line.words };
  const asked = open.reduce((sum, step) => sum + step.approvers.length, 0);
  const yes = open.reduce((sum, step) => sum + step.approved.length, 0);
  const words = open.map((step) => step.step).join(" + ") + (asked === 0 ? "" : ` · ${yes} of ${asked} approvals`);
  return { kind: line.kind, words };
}

/** The words of a step's line in the Status section. */
export function stepLine(step: LifecycleStep): string {
  if (step.state === "done") return step.by === "" ? `${step.step} · done` : `${step.step} · ${step.by}`;
  if (step.state === "historical") return `${step.step} · historical exception`;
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
  const sheet = sheetOf(text, ["approved"]);
  if (sheet === null) return null;
  const step = sheet.open(stepId);
  if (step === null) return null;
  const name = waitingOn(step).find((each) => sameName(each, approver));
  if (name === undefined) return null;
  const approved = [...step.approved, name];
  sheet.set(stepId, "approved", approved.join("; "));
  if (approved.length === step.approvers.length) {
    sheet.set(stepId, "state", "done");
    sheet.set(stepId, "by", `approved by ${joinNames(approved)}`);
    sheet.set(stepId, "at", at);
    sheet.openNext();
  }
  return sheet.text();
}

/**
 * The file with an open step skipped (SUPA-191, the Dec 7 mock in projects/project-lifecycle): its state is
 * `skipped`, `by` and `at` say who and when, and `note` says why, which is required. The step or steps that open
 * next become active. Null when the step is not open, is blocked or parked, or no reason is given.
 */
export function skipStep(text: string, stepId: string, by: string, reason: string, at: string): string | null {
  const why = oneLine(reason);
  const sheet = sheetOf(text, ["by", "at", "note"]);
  if (sheet === null || why === "") return null;
  const step = sheet.open(stepId);
  if (step === null || !canApprove(step)) return null;
  sheet.set(stepId, "state", "skipped");
  sheet.set(stepId, "by", by);
  sheet.set(stepId, "at", at);
  if (step.depends_on !== undefined) sheet.set(stepId, "evidence", [step.link, by + " skipped " + at + " — " + why].filter(Boolean).join(" · "));
  else sheet.set(stepId, "note", why);
  sheet.openNext();
  return sheet.text();
}

/**
 * The file with an open step marked blocked, with what blocks it in `note` (required): the panel's top line turns
 * red and says so, and Approve waits until it is unblocked. Null when the step is not open, already blocked, or no
 * reason is given.
 */
export function blockStep(text: string, stepId: string, reason: string): string | null {
  const why = oneLine(reason);
  const sheet = sheetOf(text, ["note"]);
  if (sheet === null || why === "") return null;
  const step = sheet.open(stepId);
  if (step === null || !canApprove(step)) return null;
  sheet.set(stepId, "state", "blocked");
  sheet.set(stepId, "note", why);
  return sheet.text();
}

/** The file with a blocked step open again: `active`, its `note` cleared. Null when the step is not blocked. */
export function unblockStep(text: string, stepId: string): string | null {
  const sheet = sheetOf(text, []);
  if (sheet === null) return null;
  const step = sheet.open(stepId);
  if (step === null || step.state !== "blocked") return null;
  sheet.set(stepId, "state", step.depends_on === undefined ? "active" : "pending");
  if (step.estimateMinutes) sheet.set(stepId, "at", new Date().toISOString());
  sheet.set(stepId, "note", "");
  if (step.depends_on !== undefined) sheet.openNext();
  return sheet.text();
}

/**
 * A project's own copy of a lifecycle it does not have yet (the "Start lifecycle" action, SUPA-191 fix 2): the
 * steps of `template` (the nearest lifecycle.csv up the tree) with every `state`, `by`, `at`, `link`, `approved`
 * and `note` cleared, those columns added where the template has none, and the first open step (or the side-by-side
 * run) set active. Null when the template holds no steps.
 */
export function startLifecycle(template: string): string | null {
  const sheet = sheetOf(template, ["state", "by", "at", "link", "approved", "note"]);
  if (sheet === null || sheet.steps().length === 0) return null;
  for (const step of sheet.steps()) {
    if (step.depends_on !== undefined) {
      sheet.set(step.id, "state", step.blocked_by ? "blocked" : "pending");
      sheet.set(step.id, "evidence", "");
      continue;
    }
    sheet.set(step.id, "state", "waiting");
    for (const column of ["by", "at", "link", "approved", "note", "waiting_on"]) sheet.set(step.id, column, "");
  }
  sheet.openNext();
  return sheet.text();
}

const oneLine = (words: string) => words.replace(/\s+/g, " ").trim();

/** A lifecycle.csv held as rows to change cell by cell, with `columns` added at the end where it has none. */
function sheetOf(text: string, columns: readonly string[]) {
  const { records } = parseCsvRecords(text);
  if (records.length === 0) return null;
  const head = headOf(records[0]!.cells);
  const rows = records.map((record) => [...record.cells]);
  const graph = usesDependencies(head);
  for (const column of graph ? [] : columns) {
    if (head.includes(column)) continue;
    head.push(column);
    rows[0]!.push(column);
  }
  for (const row of rows) while (row.length < head.length) row.push("");
  const rowOf = (id: string) => rows.find((cells, index) => index > 0 && (cells[head.indexOf("id")] ?? "").trim() === id);
  const steps = () => parseLifecycle(serialize(rows));
  return {
    steps,
    /** The step, when it is open now; else null. */
    open: (id: string): LifecycleStep | null => {
      const all = steps();
      const step = all.find((each) => each.id === id);
      return step !== undefined && (currentSteps(all).includes(step) || (graph && step.state === "blocked")) ? step : null;
    },
    set: (id: string, column: string, value: string) => {
      const row = rowOf(id);
      const at = head.indexOf(graph && column === "note" ? "blocked_by" : column);
      if (row !== undefined && at >= 0) {
        const check = graph && column === "evidence" ? marker.exec(row[at] ?? "")?.[1] : "";
        row[at] = check ? (value + " [check: " + check + "]").trim() : value;
      }
    },
    /** The step or steps open now become active where they were waiting; a parked step stays parked and holds the rest. */
    openNext: () => {
      if (graph) {
        const { eligible } = lifecycleGraph(steps());
        for (const id of eligible) {
          const row = rowOf(id);
          if (row?.[head.indexOf("state")] === "pending") row[head.indexOf("state")] = "ready";
        }
        return;
      }
      const at = head.indexOf("state");
      for (const open of currentSteps(steps())) {
        const row = rowOf(open.id);
        if (row !== undefined && at >= 0 && open.state === "waiting") {
          row[at] = "active";
          const stamp = head.indexOf("at");
          if (open.estimateMinutes && stamp >= 0) row[stamp] = new Date().toISOString();
        }
      }
    },
    text: () => serialize(rows),
  };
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

/** One name an open step waits on that reaches no inbox, as the gateway lists it (`/files/lifecycle-unknown`, SUPA-201). */
export interface NoInbox {
  readonly step: string;
  readonly name: string;
}

/**
 * The Status section's warning words for names with no inbox (Steve Jobs, 2026-12-09, SUPA-201): "Step waits on X, who
 * has no inbox", the same words orient's health gives (`apps/mcp/src/workspaceStore/lifecycleAsks.js` `noInboxWords`).
 * Only steps still open in the sheet as shown, so a save that moved the step clears its warning before the gateway's
 * list catches up; one line per name, in step order, each name once.
 */
export function noInboxLines(steps: readonly LifecycleStep[], unknown: readonly NoInbox[]): string[] {
  const lines: string[] = [];
  for (const step of currentSteps(steps)) {
    // A parked step asks nobody, so nobody it names is missed.
    if (step.state === "parked") continue;
    for (const each of unknown) {
      if (each.step !== step.id || (step.state === "failed" && !sameName(each.name, repairOwner(step)) && !sameName(each.name, externalHold(step)))) continue;
      const words = `Step waits on ${each.name}, who has no inbox`;
      if (!lines.includes(words)) lines.push(words);
    }
  }
  return lines;
}
