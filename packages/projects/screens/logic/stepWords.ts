/** What a project's step says on its line and in its details, from its row in `lifecycle.csv`. Pure: `StepLine.tsx` draws it. */

import { externalHold, reasonOf, repairOwner, sameName, waitingOn, type LifecycleStep } from "./lifecycle";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-07 10:40 AM ET" as the panel says a time: "10:40 AM Dec 7". */
export function shortAt(at: string): string {
  const found = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}:\d{2}\s*[AP]M)/i.exec(at.trim());
  if (found === null) return at;
  return `${found[4]!.toUpperCase()} ${MONTHS[Number(found[2]) - 1] ?? ""} ${Number(found[3])}`;
}

/** The approver name, as the step spells it, that the viewer answers to; null when they are not one still waiting. */
export function myApproval(step: LifecycleStep, me: readonly string[]): string | null {
  return waitingOn(step).find((who) => me.some((mine) => sameName(mine, who))) ?? null;
}

/** The note or sheet a step's `link` names ("projects/x/about.md (Steve approved)"), else null. */
export function linkedFile(link: string): string | null {
  const found = /(?:^|\s)([^\s()]+\.(?:md|csv))(?=$|[\s),;])/i.exec(link);
  return found === null ? null : found[1]!;
}

/** The state a screen reader hears after a step's name, now that no mark draws it. */
export const STATE_WORD: Record<LifecycleStep["state"], string> = { pending: "pending", ready: "ready", cancelled: "cancelled", waiting: "not yet", active: "open", done: "done", skipped: "skipped", blocked: "blocked", parked: "parked", failed: "failed", historical: "historical exception" };

/** What the end of a step's line says when it was set aside. */
export const SET_ASIDE: Partial<Record<LifecycleStep["state"], string>> = { skipped: "Skipped", parked: "Parked", historical: "Historical exception", cancelled: "Cancelled" };

/** A sheet whose steps name what they depend on, rather than running in order. */
export const isGraphStep = (step: LifecycleStep): boolean => step.depends_on !== undefined;

function assigneeName(value: string): string {
  if (value === "builder") return "Builder";
  const match = /^(subagent|position):(.+)$/.exec(value);
  if (!match) return value;
  const role = match[2]!.replace(/-/g, " ").replace(/^(cto|sre|qa|ux)$/i, (word) => word.toUpperCase());
  return match[1] === "subagent" ? `${role} subagent` : role;
}

/** Who a step's line names: its assignee in a graph, who did it once done, and who has it while open (its approvers, with a tick on those who said yes, else its owner). */
export function stepWho(step: LifecycleStep, current: boolean): string {
  if (isGraphStep(step)) return assigneeName(step.owner);
  if (step.state === "done") return step.by;
  if (!current) return "";
  const hold = externalHold(step);
  if (hold !== "") return hold;
  if (step.approvers.length === 0 || step.state === "blocked" || step.state === "parked") return step.owner;
  return step.approvers.map((who) => (step.approved.includes(who) ? `${who} ✓` : who)).join(", ");
}

export interface StepDetail {
  readonly label: string;
  readonly words: string;
  /** The file the words name, which they open. */
  readonly file?: string | null;
}

/** The details under an opened step, in order; one with nothing to say is left out. */
export function stepDetails(step: LifecycleStep, { current, paused }: { current: boolean; paused: boolean }): readonly StepDetail[] {
  const { state } = step;
  const graph = isGraphStep(step);
  const failed = state === "failed";
  const held = state === "blocked" || state === "parked";
  const hold = externalHold(step);
  const linked = (label: string, words: string): StepDetail => ({ label, words, file: linkedFile(words) });
  const details: (StepDetail | false)[] = [
    graph && { label: "Assignee", words: stepWho(step, current) },
    graph && { label: "Depends on", words: step.depends_on ?? "" },
    { label: "Done when", words: step.doneWhen },
    !paused && !failed && hold === "" && state !== "historical" && step.approvers.length > 0 && {
      label: "Approvers",
      words: `${step.approvers.join(", ")} · getting them is ${step.owner === "" ? "the owner" : step.owner}'s job`,
    },
    current && { label: "Waiting on", words: hold },
    { label: "FYI", words: step.fyi?.join(", ") ?? "" },
    { label: "Self-review", words: step.selfReview?.join(", ") ?? "" },
    failed && { label: "Back with", words: graph ? "Builder" : repairOwner(step) || "No builder assigned" },
    failed && { label: "Failure", words: reasonOf(step) },
    state === "historical" && { label: "Reason", words: step.note },
    linked("Template", step.template),
    { label: graph ? "Instructions" : "Prompt for agents", words: step.prompt },
    (held || (state === "skipped" && !graph)) && {
      label: state === "skipped" ? "Why skipped" : state === "parked" ? "Why parked" : "Blocked by",
      words: graph ? step.note : reasonOf(step),
    },
    // With no note, the reason above already says the link.
    (graph || !(held || state === "skipped") || step.note !== "") && linked(graph ? "Evidence" : step.id === "brief" ? "Brief" : "Link", step.link),
  ];
  return details.filter((each): each is StepDetail => each !== false && each.words !== "");
}
