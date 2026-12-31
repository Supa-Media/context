/**
 * How a project's `lifecycle.csv` reads: its steps, which are open now, whom each waits on and what it tells them. Pure:
 * the gateway keeps the asks (`packages/projects/object/lifecycleAsks.js`), and the app's own reading of a sheet
 * (`screens/logic/lifecycle.ts`) agrees with this one.
 */
import { parseCsvRecords } from "../../shared/src/sheetCsv.cjs";
import { isCantLifecycleState, isHistoricalBrief, normalizeLifecycleState, splitLifecycleApprovers } from "../../shared/src/lifecycleCells.cjs";
import { plainName, sameName, shortWords } from "../../shared/src/plainWords.cjs";
import { graphAsks, graphStep } from "./graphSteps.js";
import { DEFAULT_PROJECT_ROOTS, projectPlace } from "./projectPlace.js";
import { runsSeatCheck, seatStepNote, seatStepPrompt } from "./seatSteps.js";

export const LIFECYCLE_FILE = "lifecycle.csv";
/** Steps one sheet is read for at most. */
const MAX_STEPS = 60;
export const closed = (step) => step.state === "done" || step.state === "skipped" || step.state === "historical";
export const isFailedVerification = (step) => step.type === "verification" && step.state === "failed";
export const responsibleOwner = (step) => isFailedVerification(step) && step.builder ? step.builder : step.owner;
/** On hold on purpose (`parked`): asks nobody and holds the steps after it. */
const parked = (step) => step.state === "parked";
/** The names in a cell, `;` between them. */
export const namesIn = (cell) => String(cell ?? "").split(";").map((each) => each.trim()).filter((each) => each !== "");
const headOf = (cells) => cells.map((cell) => String(cell).trim().toLowerCase().replace(/:[a-z]+$/, ""));
const escape = (words) => words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The steps a lifecycle.csv holds, as the app reads them (`lifecycle.ts` `parseLifecycle`): `[{id, step, type, owner,
 * builder, approvers, fyi, selfReview, approved, state, due, at}]`, rows with no id or step left out.
 */
export function lifecycleSteps(text, builder = "builder", position = slug => "position:" + slug) {
  const { records } = parseCsvRecords(String(text ?? ""));
  if (records.length === 0) return [];
  const head = headOf(records[0].cells);
  const col = (cells, name) => {
    const at = head.indexOf(name);
    return at < 0 ? "" : String(cells[at] ?? "").trim();
  };
  return stepsRead(records.slice(1).map(({ cells }) => (name) => col(cells, name)), (name) => head.includes(name), builder, position);
}

/** The same steps from a sheet's rows in the row index, whose columns carry the names the app declares (`lifecycleSheet.js`). */
export function stepsOfRows(rows, builder, position) {
  const has = rows[0]?.values ?? {};
  const read = ({ values }) => (name) => values[name === "done when" ? "done_when" : name] ?? "";
  return stepsRead(rows.map(read), (name) => Object.hasOwn(has, name), builder, position);
}

/** The steps of rows, each a reader of its cells by name. */
function stepsRead(rows, has, builder = "builder", position = slug => "position:" + slug) {
  const graph = has("assignee") && has("depends_on");
  const steps = [];
  for (const row of rows) {
    const id = row("id");
    const step = row("step");
    if (id === "" || step === "") continue;
    const state = normalizeLifecycleState(row("state"));
    const { approvers, fyi, selfReview } = splitLifecycleApprovers(row("approvers"), row("fyi"));
    const link = row("link");
    const listed = namesIn(row("approved"));
    steps.push({
      id,
      step,
      type: row("type").toLowerCase() === "verification" ? "verification" : "blocking",
      owner: row("owner"),
      builder: row("builder"),
      approvers,
      fyi,
      selfReview,
      link,
      // An approval carries its time and thread after the name ("Urkel (9:08 PM ET, t_xjp3)"); an older copy says
      // "X approved" in `link`.
      approved: state === "historical" ? [] : approvers.filter((who) => listed.some((each) => sameName(each, who)) || new RegExp(`${escape(plainName(who))}\\s+approved`, "i").test(link)),
      state,
      ...(isCantLifecycleState(row("state")) ? { cant: true } : {}),
      due: row("due"),
      at: row("at"),
      doneWhen: row("done when"),
      prompt: seatStepPrompt(row("type")) ?? row("prompt"),
      waitingOn: row("waiting_on"),
      ...(graph ? graphStep(row, builder, position) : {}),
    });
    if (steps.length >= MAX_STEPS) break;
  }
  return steps.map((step) => step.state === "historical" && !isHistoricalBrief(step, steps) ? { ...step, state: "waiting" } : step);
}

/**
 * A pinned step's unblock note (`describe`): `{waitsOn, action, doneWhen, blocked}`. What it waits on is the owner doing
 * the step, or for an approver their approval; the action comes from its `prompt`, with the sheet edit that clears it.
 */
export function unblockNote({ step, stepName, owner, state, doneWhen, prompt }, roles = [], via = []) {
  const ownerName = plainName(owner) || "its owner";
  const blocked = state === "blocked";
  const approver = !roles.includes("owner") && roles.includes("approve");
  const who = via.length > 0 ? via.join(" and ") : null;
  if (prompt?.startsWith("Resolve blocker: ") || prompt?.startsWith("Project step: ")) {
    const action = blocked ? prompt : (state === "failed" ? "Fix the failed result. " : "") + prompt.slice(14) + " Record evidence and update state.";
    return { waitsOn: ownerName + " for " + quotedStep(stepName), action, blocked: blocked || state === "failed", doneWhen: shortWords(doneWhen) };
  }
  if (roles.includes("owner") && runsSeatCheck(prompt)) return seatStepNote({ step, stepName: quotedStep(stepName), ownerName, state, doneWhen: shortWords(doneWhen) });
  if (state === "failed" && roles.includes("owner")) {
    return {
      waitsOn: `${ownerName} to fix ${quotedStep(stepName)}`,
      action: `fix what failed, rerun the check (the builder's own review subagent, on production or a preview), and record the result in the ${step} row with by, at and link`,
      doneWhen: shortWords(doneWhen),
      blocked: true,
    };
  }
  if (roles.includes("cant")) {
    const action = `read why in the ${step} row, then set its owner to whoever should do it, or change what it asks, and its state back to active`;
    return { waitsOn: `you, as ${ownerName} can't do ${quotedStep(stepName)}`, action, doneWhen: shortWords(doneWhen), blocked: false };
  }
  if (roles.includes("waiting")) {
    return {
      waitsOn: `${who ?? "you"} for ${ownerName}'s step ${quotedStep(stepName)}`,
      action: "do what it needs, then clear waiting_on in the sheet so the step returns to its owner",
      doneWhen: shortWords(doneWhen),
      blocked,
    };
  }
  if (approver) {
    return {
      waitsOn: `${who ?? "your"}${who ? "'s" : ""} approval of ${quotedStep(stepName)}`,
      action: who ? `get ${who}'s yes in their own words, then add their name to its approved column` : "approve it by adding your name to its approved column",
      doneWhen: shortWords(doneWhen),
      blocked,
    };
  }
  const todo = shortWords(prompt);
  const clear = `set ${step} to done in the sheet with by, at and the link`;
  return {
    waitsOn: `${ownerName} to ${blocked ? "unblock" : "do"} ${quotedStep(stepName)}`,
    action: todo === "" ? clear : `${todo.replace(/[.\s]+$/, "")}; then ${clear}`,
    doneWhen: shortWords(doneWhen),
    blocked,
  };
}
const quotedStep = (name) => `"${String(name ?? "")}"`;

/**
 * The steps open now (`lifecycle.ts` `currentSteps`): the first not closed, and its verification neighbours. A parked
 * step holds everything after it: none when the first open step is parked, and a verification run stops at one.
 */
export function currentSteps(steps) {
  if (steps[0]?.assignee) return graphAsks(steps);
  const first = steps.findIndex((step) => !closed(step));
  if (first < 0 || parked(steps[first])) return [];
  if (steps[first].type !== "verification") return [steps[first]];
  const run = [];
  for (const step of steps.slice(first)) {
    if (step.type !== "verification" || parked(step)) break;
    if (!closed(step)) run.push(step);
  }
  return run;
}

/**
 * Who an open step waits on: `[{name, role}]`, the owner, then each approver not yet approved. With `ownerOnlyWhenBlocked`
 * a `blocked` step waits on its owner alone: nobody approves work that is not moving (Urkel, t_3li1).
 */
export function waitsOn(step, { ownerOnlyWhenBlocked = false } = {}) {
  const out = [];
  // A step may name several owners, separated by ";" as approvers are ("Steve Jobs (scope); Urkel (screens)").
  for (const who of namesIn(responsibleOwner(step))) {
    if (plainName(who) !== "") out.push({ name: plainName(who), role: "owner" });
  }
  if (isFailedVerification(step) || (ownerOnlyWhenBlocked && step.state === "blocked")) return out;
  for (const who of step.approvers) {
    if (step.approved.includes(who) || plainName(who) === "") continue;
    out.push({ name: plainName(who), role: "approve" });
  }
  return out;
}

/**
 * The project a lifecycle sheet is for, `{project, path}`, or null: `<project folder>/lifecycle.csv` beside the folder's
 * front note, or `<name>.lifecycle.csv` beside a one-note project. A folder's shared `projects/lifecycle.csv` is a
 * template, never a project's, as are sheets under `archive/` or a `_` folder.
 */
export const isLifecycleSheetPath = (path) => path.endsWith(`/${LIFECYCLE_FILE}`) || path.endsWith(`.${LIFECYCLE_FILE}`);

export function projectOfLifecycle(path, roots = DEFAULT_PROJECT_ROOTS) {
  if (typeof path !== "string" || path.toLowerCase().startsWith("archive/")) return null;
  const slash = path.lastIndexOf("/");
  const folder = slash < 0 ? "" : path.slice(0, slash);
  const name = path.slice(slash + 1);
  if (name === LIFECYCLE_FILE) {
    if (folder === "") return null;
    const place = projectPlace(`${folder}/about.md`, roots);
    return place !== null && place.kind !== "note" ? { project: folder.split("/").pop(), path } : null;
  }
  if (name.endsWith(`.${LIFECYCLE_FILE}`)) {
    const note = `${path.slice(0, -(LIFECYCLE_FILE.length + 1))}.md`;
    const place = projectPlace(note, roots);
    return place !== null && place.kind === "note" ? { project: name.slice(0, -(LIFECYCLE_FILE.length + 1)), path } : null;
  }
  return null;
}

/** What the thread of a line about an ask nobody took starts with. */
export const RELAY_THREAD = "lifecycle-relay:";

/** The one sentence a manager reads: the dark bot, the step, and the original ask thread (`lifecycle:<step>`). */
export function relayLine({ bot, step, stepName = "", project = "", thread, note }) {
  const name = stepName !== "" ? `"${stepName}" (${step})` : step;
  const of = project !== "" ? ` of ${project}` : "";
  return `${bot} has not checked in for over 2 hours and its ask ${thread} on step ${name}${of} in ${note} is still waiting, so please see it is picked up.`;
}
