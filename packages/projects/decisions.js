/**
 * An approval, read from a project's lifecycle and written back into it. Who may approve, and what an answer means, are the
 * gateway's (`approvals/`). `notes` are the session's own (the gateway's `apps/sessionNotes.js`); `roots()` the folders
 * projects sit in.
 */
import { noteProperties } from "../sdk/properties.js";
import { decisionPatch, decisionRow } from "./rules/decisionPatch.js";
import { plainName } from "../shared/src/plainWords.cjs";
import { currentSteps, isFailedVerification, lifecycleSteps } from "./rules/lifecycleSteps.js";

const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const RECEIPT = /^decision-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function requirePerson(notes, change = false) {
  if (!notes.inPerson(change)) throw new Error("Lifecycle decision access refused");
}

/**
 * The project's one visible lifecycle sheet, `{path, revision, csv}`. `sheets`, a Map one review pass makes
 * (`authorityReviews.js` `chartView`), holds each project's read for that pass, so every rule of a project and both
 * of a rule's checks (access, then the step) share one read. Each is a `read_note`, which replays the note's editing
 * history in its workspace object (`ws.collab.read`), and a runner's work check-in read every sheet twice per rule,
 * per project root, all at once (MCP step trace, production, 2026-12-21: `obj:ws.collab.read` in 14% of orients,
 * p50 9.8 s summed per request). Only a pass that writes nothing shares one; a write reads afresh.
 */
function readSheet({ notes, roots, project, sheets = null, stored = false }) {
  if (!(sheets instanceof Map)) return readSheetOnce({ notes, roots, project });
  requirePerson(notes);
  if (!sheets.has(project)) {
    const pending = readSheetOnce({ notes, roots, project, stored });
    pending.catch(() => {});
    sheets.set(project, pending);
  }
  return sheets.get(project);
}

async function readSheetOnce({ notes, roots, project, stored = false }) {
  requirePerson(notes);
  // A read-only pass may read the stored text alone: a `.csv` has no editing history, so its etag, and the decision id
  // hashed from it, are the ones an ordinary read gives. A write always reads the ordinary way.
  if (typeof project !== "string" || !SLUG.test(project)) throw new Error("Invalid lifecycle project");
  const sheets = await Promise.all((await roots()).map((root) => notes.read(`${root}/${project}/lifecycle.csv`, { stored })));
  const visible = sheets.filter(Boolean);
  if (visible.length !== 1) throw new Error("Lifecycle decision sheet unavailable");
  const [{ path, etag, text }] = visible;
  const front = await notes.read(path.replace(/lifecycle\.csv$/, "about.md"), { stored });
  const status = front === null ? null : noteProperties(front.text)?.status;
  if (typeof status === "string" && /^(parked|deferred)$/i.test(status.trim())) throw new Error("Lifecycle decision sheet unavailable");
  return { path, revision: etag, csv: text };
}

/** Refuses unless this session may read the project's lifecycle. */
export async function requireDecisionAccess(input) {
  await readSheet(input);
}

function activeGate(csv, step, decision) {
  const active = currentSteps(lifecycleSteps(csv)).find(({ id }) => id === step);
  if (active && isFailedVerification(active)) throw new Error("Failed verification requires repair");
  if (active?.assignee && decisionRow(csv, step).policy === decision) return active;
  if (!active?.approvers.includes(decision) || active.approved.includes(decision))
    throw new Error("Missing explicit active lifecycle gate");
  return active;
}

export async function readDecisionStep({ step, decision, ...input }) {
  const { csv, revision } = await readSheet(input);
  const { link } = decisionCells(csv, step);
  const active = activeGate(csv, step, decision);
  return {
    revision,
    owner: plainName(active.owner),
    subject: active.step,
    evidence: [active.doneWhen, link].filter(Boolean).join("\n"),
  };
}

function decisionCells(csv, step) {
  const { head, target, policy } = decisionRow(csv, step);
  const read = (name) => target.cells[head.indexOf(name)];
  return {
    waiting: read("waiting_on") ?? "",
    link: read(policy ? "evidence" : "link"),
    approved: policy ? [] : read("approved").split(";"),
  };
}

/**
 * Project a verified approval into the exact lifecycle revision opened by the proposal.
 *
 * Kept apart from the gateway's `approvals/recordAnswer.js` on purpose, though both write one row of a lifecycle: this one posts no
 * mail, refuses rather than trying again over another version, and keeps the sheet's own spelling byte for byte.
 * One step for both would weaken those (docs/decisions/app-and-console/seat-checks.md).
 */
export async function writeDecision({ notes, roots, proposal, evidence, id }) {
  requirePerson(notes, true);
  if (proposal.workspace !== notes.workspace || typeof evidence !== "string" || !RECEIPT.test(evidence)) {
    throw new Error("Invalid lifecycle decision receipt");
  }
  const { project, step, decision } = proposal;
  const { path, revision, csv } = await readSheet({ notes, roots, project });
  const { waiting, link, approved } = decisionCells(csv, step);
  const receiptPrefix = `${evidence} resume=`;
  const receipt = link.split(/\r?\n/).find((line) => line.startsWith(receiptPrefix));
  if (receipt) {
    const active = currentSteps(lifecycleSteps(csv)).find(({ id }) => id === step);
    const owner = plainName(active?.owner);
    const clear =
      active?.waitingOn === "" &&
      !isFailedVerification(active) &&
      active.approvers.includes(decision) &&
      active.approvers.every((name) => active.approved.includes(name)) &&
      approved.some((name) => plainName(name).toLowerCase() === plainName(decision).toLowerCase());
    const sameOwner = encodeURIComponent(owner) === receipt.slice(receiptPrefix.length);
    return { path, resume: owner && sameOwner && clear ? { owner, key: evidence } : null };
  }
  if (revision !== proposal.revision) throw new Error("Lifecycle sheet etag mismatch");

  const active = activeGate(csv, step, decision);
  const clearsWait = active.waitingOn === decision;
  const hasOtherApproval = active.approvers.some((name) => name !== decision && !active.approved.includes(name));
  const owner = !active.assignee && (clearsWait || !active.waitingOn) && !hasOtherApproval ? plainName(active.owner) : "";
  const next = decisionPatch({
    csv,
    step,
    expectedEtag: proposal.revision,
    currentEtag: revision,
    principal: decision,
    waitingOn: active.waitingOn,
    nextWaitingOn: clearsWait ? "" : waiting,
    evidence: receiptPrefix + encodeURIComponent(owner),
    feedbackId: id,
  });

  const done = await notes.save({ path, text: next, etag: revision });
  if (done.conflict) throw new Error("Lifecycle decision write conflict");
  if (!done.saved) throw new Error("Lifecycle decision write refused");
  return { path, resume: owner ? { owner, key: evidence } : null };
}
