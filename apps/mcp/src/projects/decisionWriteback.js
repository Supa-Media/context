import { noteProperties } from "../../../../packages/sdk/properties.js";
import { hasScope, SCOPE_READ, SCOPE_WRITE } from "../session.js";
import { sandboxGateOf } from "../labSandbox/policy.js";
import { callToolForSession } from "../tools/session.js";
import { readNoteForGateway } from "../tools/dispatch.js";
import { readMarkdownForGateway } from "../notes/markdownRead.js";
import { currentSteps, isFailedVerification, lifecycleSteps, plainName } from "./object/lifecycleAsks.js";
import { decisionPatch, decisionRow } from "../../../../packages/projects/rules/decisionPatch.js";
import { projectRootsOf } from "./projectIds.js";

const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const RECEIPT = /^decision-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const textOf = (result) => result?.content?.[0]?.text ?? "";

function requireScope(store, session, scope) {
  const actor = store?.actor;
  if (
    !session?.workspaceId ||
    actor?.workspaceId !== session.workspaceId ||
    !session.actorUserId ||
    actor.userId !== session.actorUserId ||
    !session.grantId ||
    actor.grantId !== session.grantId ||
    !session.actorClientId ||
    actor.clientId !== session.actorClientId ||
    session.helper ||
    session.texChatId ||
    session.labSandbox ||
    sandboxGateOf(store.env) ||
    !hasScope(session, scope)
  ) {
    throw new Error("Lifecycle decision access refused");
  }
}

/**
 * The project's one visible lifecycle sheet, `{path, revision, csv}`. `sheets`, a Map one review pass makes
 * (`authorityReviews.js` `chartView`), holds each project's read for that pass, so every rule of a project and both
 * of a rule's checks (access, then the step) share one read. Each is a `read_note`, which replays the note's editing
 * history in its workspace object (`ws.collab.read`), and a runner's work check-in read every sheet twice per rule,
 * per project root, all at once (MCP step trace, production, 2026-12-21: `obj:ws.collab.read` in 14% of orients,
 * p50 9.8 s summed per request). Only a pass that writes nothing shares one; a write reads afresh.
 */
function readDecisionSheet({ store, session, project, sheets = null, markdownReads = false }) {
  if (!(sheets instanceof Map)) return readDecisionSheetOnce({ store, session, project });
  requireScope(store, session, SCOPE_READ);
  if (!sheets.has(project)) {
    const pending = readDecisionSheetOnce({ store, session, project, markdownReads });
    pending.catch(() => {});
    sheets.set(project, pending);
  }
  return sheets.get(project);
}

async function readDecisionSheetOnce({ store, session, project, markdownReads = false }) {
  requireScope(store, session, SCOPE_READ);
  // A read-only pass may read the stored text alone (`markdownRead.js`): a `.csv` has no editing history, so its
  // etag, and the decision id hashed from it, are the ones `read_note` gives. A write always reads through `read_note`.
  const readNote = markdownReads ? readMarkdownForGateway : readNoteForGateway;
  if (typeof project !== "string" || !SLUG.test(project)) throw new Error("Invalid lifecycle project");
  const roots = await projectRootsOf(store);
  const sheets = await Promise.all(
    roots.map(async (root) => {
      const path = `${root}/${project}/lifecycle.csv`;
      const read = await readNote(store, session.scope, path);
      const revision = /^etag: (\S+)/.exec(textOf(read))?.[1];
      if (!read.isError && read.opened?.path === path && revision) {
        return { path, revision, csv: read.opened.text };
      }
      return null;
    }),
  );
  const visible = sheets.filter(Boolean);
  if (visible.length !== 1) throw new Error("Lifecycle decision sheet unavailable");
  const frontPath = visible[0].path.replace(/lifecycle\.csv$/, "about.md");
  const front = await readNote(store, session.scope, frontPath);
  if (!front.isError && front.opened?.path === frontPath) {
    const status = noteProperties(front.opened.text)?.status;
    if (typeof status === "string" && /^(parked|deferred)$/i.test(status.trim())) throw new Error("Lifecycle decision sheet unavailable");
  }
  return visible[0];
}

export async function requireDecisionAccess(input) {
  await readDecisionSheet(input);
}

function activeGate(csv, step, decision) {
  const active = currentSteps(lifecycleSteps(csv)).find(({ id }) => id === step);
  if (active && isFailedVerification(active)) throw new Error("Failed verification requires repair");
  if (active?.assignee && decisionRow(csv, step).policy === decision) return active;
  if (!active?.approvers.includes(decision) || active.approved.includes(decision))
    throw new Error("Missing explicit active lifecycle gate");
  return active;
}

export async function readDecisionStep({ store, session, project, step, decision, sheets = null, markdownReads = false }) {
  const { csv, revision } = await readDecisionSheet({ store, session, project, sheets, markdownReads });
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
 * Kept apart from `approvals/recordAnswer.js` on purpose, though both write one row of a lifecycle: this one posts no
 * mail, refuses rather than trying again over another version, and keeps the sheet's own spelling byte for byte.
 * One step for both would weaken those (docs/decisions/app-and-console/seat-checks.md).
 */
export async function decisionWriteback({ store, session, proposal, evidence, id }) {
  requireScope(store, session, SCOPE_WRITE);
  if (proposal.workspace !== session.workspaceId || typeof evidence !== "string" || !RECEIPT.test(evidence)) {
    throw new Error("Invalid lifecycle decision receipt");
  }
  const { project, step, decision } = proposal;
  const { path, revision, csv } = await readDecisionSheet({ store, session, project });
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

  const saved = await callToolForSession(
    {
      name: "write_note",
      arguments: { path, content: next, expected_etag: revision },
    },
    store,
    session,
    { legacy: true },
  );
  const result = textOf(saved);
  if (saved?.isError || !result.startsWith(`written: ${path} (etag `)) {
    if (/^conflict:/i.test(result)) throw new Error("Lifecycle decision write conflict");
    throw new Error("Lifecycle decision write refused");
  }
  return { path, resume: owner ? { owner, key: evidence } : null };
}
