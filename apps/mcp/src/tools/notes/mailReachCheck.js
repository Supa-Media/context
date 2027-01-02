/**
 * The mail-reach check on a bot's send (`mail/mailReach.js`, `organization/policies/company/mail.md`): read the policy note's
 * front matter and the org chart on every send, judge the line, and refuse it (when the note says
 * `enforced: true`) or warn and log (until then). Every refusal is logged by reason and position ids, never a note's
 * words, as role mail's are (`mailRoleTo.js`).
 */
import { FROM_CONTEXT } from "./humanLine.js";
import mail from "../../../../../packages/shared/src/mail.cjs";
import { factProps } from "../../tree/facts.js";
import { MAIL_POLICY_PATHS, reachPolicy, reachRefusal, reachVerdict } from "../../mail/mailReach.js";

const { EVERYONE } = mail;
export const MAX_ESCALATION_REASON = 300;

function log(event, fields) {
  try {
    console.warn(JSON.stringify({ event, ...fields }));
  } catch {
    // Logging never breaks the answer.
  }
}

/** The lines of the thread this one answers (`mailThread.js`: a thread is its first line and the replies to it). */
const threadOf = (events, root) => (root ? events.filter((e) => e.kind === "mail" && (e.at === root || e.replyTo === root)) : []);

/** `mail.escalation` as given: null when left out, else the trimmed reason, or `{error}`. */
export function escalationOf(request) {
  if (request.escalation === undefined || request.escalation === null) return { reason: null };
  if (typeof request.escalation !== "string" || request.escalation.trim().length > MAX_ESCALATION_REASON) {
    return { error: `mail.escalation is why this must go past your manager, in at most ${MAX_ESCALATION_REASON} characters` };
  }
  return { reason: request.escalation.trim() };
}

/**
 * `{}` to send as it is; `{error}` to refuse; `{warn}` to send with a warning (policy not enforced yet); `{copy}` when
 * it is an allowed escalation whose copy goes to `copy.copyTo`.
 *
 * @param {object} store
 * @param {{bot: string|null, to: string, events: any[], root: string|null, escalation: string|null, workspace?: string|null}} line
 */
export async function reachCheck(store, { bot, to, events, root, escalation }) {
  // People are never restricted (`humans_unrestricted`), and a line to everyone asks nobody.
  if (!bot || !to || to === EVERYONE) return {};
  if (typeof store.objectBots?.position !== "function") return {};
  // The new home first; the old top-level `policies/` only when the new home has none.
  const props = await factProps(store, MAIL_POLICY_PATHS);
  const found = MAIL_POLICY_PATHS.map((path) => props?.get(path)).find((each) => reachPolicy(each?.props?.properties ?? null) !== null);
  const policy = reachPolicy(found?.props?.properties ?? null);
  if (!policy) return {};
  const chart = await store.objectBots.position("reach", { by: bot, as: "mail-policy" });
  if (!chart?.ok) {
    log("mail_reach_unread", { workspace: store.workspaceId ?? null, from: bot });
    return {};
  }
  const verdict = reachVerdict(chart, policy, { bot, to, escalation, thread: threadOf(events, root) });
  if (verdict.ok) {
    if (verdict.escalation) log("mail_reach_escalation", { workspace: store.workspaceId ?? null, from: verdict.escalation.from, to, copy: verdict.escalation.copyTo });
    return verdict.escalation ? { copy: { ...verdict.escalation, target: to } } : {};
  }
  log(policy.enforced ? "mail_reach_refused" : "mail_reach_would_refuse", {
    workspace: store.workspaceId ?? null,
    reason: verdict.reason,
    bot,
    from: verdict.from,
    to: verdict.to,
    instead: verdict.instead,
    chart: chart.version ?? null,
  });
  return policy.enforced ? { error: reachRefusal(verdict) } : { warn: reachRefusal(verdict, { enforced: false }) };
}

/**
 * After an escalation is written: its copy to the sender's manager, as an FYI in their position conversation's
 * standing "Escalation copies" thread. Returns the line to add to the answer. A failed copy never undoes the send.
 */
export async function sendEscalationCopy(send, { copy, path, as }) {
  if (!copy?.copyTo) return null;
  const target = copy.target.replace(/^role:/, "");
  // An ask that keeps bouncing is the manager's to settle (`fourMessages.js`): it is asked, not only told.
  if (copy.stuck) {
    const sent = await send({ [FROM_CONTEXT]: true, path: "inbox/mail/direct", mail: { text: `${copy.stuck.asked} questions back under one ask from ${target}, and it is still open: ${path}, thread ${copy.stuck.thread}. Can you settle it between us?`, to: `role:${copy.copyTo}`, kind: "ask", used: 0, topic: `Stuck ask ${copy.stuck.thread}`, position: copy.from, ...(as ? { as } : {}) } }).catch(() => null);
    return sent === null || sent.isError ? `mail: this is question ${copy.stuck.asked} under one ask, and ${copy.copyTo} (your manager) could not be asked; ask them yourself` : `mail: this is question ${copy.stuck.asked} under one ask, so ${copy.copyTo} (your manager) was asked to settle it`;
  }
  const text = `Copy: escalated to ${target} in ${path}, past you. Reason: ${copy.reason || "none given"}`;
  try {
    const sent = await send({
      [FROM_CONTEXT]: true,
      path: "inbox/mail/direct",
      mail: { text, to: `role:${copy.copyTo}`, kind: "note", used: 0, topic: "Escalation copies", standing: true, position: copy.from, ...(as ? { as } : {}) },
    });
    if (sent?.isError) return `mail: escalation copy to ${copy.copyTo} was not sent (${(sent.content?.[0]?.text ?? "").slice(0, 160)}); tell them yourself`;
    return `mail: escalation; ${copy.copyTo} (your manager) got a copy in inbox/mail/direct`;
  } catch {
    return `mail: escalation copy to ${copy.copyTo} was not sent; tell them yourself`;
  }
}
