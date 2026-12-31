/**
 * Who may close, answer or reopen an ask (Seyi, 2026-12-22 11:05 PM ET: "make ask policies a first party thing as well
 * with enforcable fields"). The policy is a note in the workspace, `organization/policies/company/asks.md`, front
 * matter `policy: asks`, read on every act as the mail policy is (`mail/mailReach.js`).
 *
 * - No note, or one with `policy` set to anything else: nothing is refused. Whoever can edit the note an ask lives in
 *   can close it, and that check is the caller's, made before this one, so a policy only ever narrows it.
 * - `enforced: true` refuses. Any other value logs what it would have refused and lets it through.
 * - `who_can_close`, `who_can_reopen`, `protected_closed_by`: lists of `editors` (anyone who can edit the note),
 *   `asker`, `person_asked`, `managers` (above the asker in the chart) and `assistants` (holding the `mail` or
 *   `obligations` power for the person asked).
 * - `approvals_closed_by`: who may close an ask that is an approval (`mail.approval`, `mail.cjs` `approvalOf`; a formal
 *   review is never closed at all). An assistant's answer would clear one too, so it is held to the same list. Nothing
 *   is guessed from an ask's words. Left out, an approval closes like any other ask.
 * - `reason_required` for a close, `left_for_you_needs_reason` for an assistant leaving an ask to its person.
 * - `closes_unanswered_after_days` (1 to 365): an ask on a person closes by itself once nobody has written in its thread
 *   for that many days, whatever `enforced` says (`workspaceStore/asks/unanswered.js`). `closes_unanswered: preview`
 *   lists what would close and closes nothing; `off`, or a word that is neither, stops it.
 * - `bots_answer_within_minutes` (5 to 1440): when an ask from one bot to another is due, whatever `enforced` says and
 *   whatever later time its words name (`workspaceStore/asks/answerBy.js`). Left out or misspelled, it has no due time.
 *
 * A person's standing rules for their asks (`ask-rules/`) are another thing: they choose which asks to close, and this
 * says who may. A rule's close is judged here like any other, so the policy wins.
 */
import { factProps } from "../tree/facts.js";
import { above, recipientSeat } from "../mail/mailReach.js";
import { assistantsWithPower } from "../organization/assistantPowers.js";
import { policyPaths } from "../organization/policyPaths.js";

/** Where the asks policy is: under `organization/policies/`, or the old top-level `policies/`. */
export const ASK_POLICY_PATHS = policyPaths("company/asks.md");
export const ASK_POLICY_PATH = ASK_POLICY_PATHS[0];
const WHO = Object.freeze(["editors", "asker", "person_asked", "managers", "assistants"]);
/** Who is nearest an approval: the list a policy that can't be read, or is misspelled, falls back to. */
const CLOSEST = Object.freeze(["person_asked", "asker"]);
const WHO_WORDS = { asker: "whoever asked", person_asked: "the person it's on", managers: "a manager of whoever asked", assistants: "the assistant of the person it's on" };

const text = (value) => (typeof value === "string" ? value.trim() : "");
const isTrue = (value) => value === true || text(value).toLowerCase() === "true";

/** A setting's list, or `fallback` where it is left out or holds a word that is not one of `allowed`. */
function listOf(value, allowed, fallback) {
  if (value === undefined || value === null) return fallback;
  const list = (Array.isArray(value) ? value : [value]).map((each) => text(each).toLowerCase());
  return list.every((each) => allowed.includes(each)) ? list : fallback;
}

/** Asks nobody answers closing by age: `{ days, on }`, or null where the policy asks for none or can't be read as said. */
function unansweredOf({ closes_unanswered_after_days: after, closes_unanswered: how }) {
  const days = Number(typeof after === "string" ? after.trim() || NaN : after);
  const mode = how === undefined || how === true ? "on" : text(how).toLowerCase();
  if (typeof after === "boolean" || !Number.isInteger(days) || days < 1 || days > 365 || !["on", "true", "preview"].includes(mode)) return null;
  return { days, on: mode !== "preview" };
}

/** The minutes a bot has to answer another bot's ask, or null where the policy sets none or can't be read as said. */
function answerMinutesOf(value) {
  const minutes = Number(typeof value === "string" ? value.trim() || NaN : value);
  return typeof value === "boolean" || !Number.isInteger(minutes) || minutes < 5 || minutes > 1440 ? null : minutes;
}

/** The policy from a note's front matter, or null when the note is not an asks policy. */
export function askPolicyOf(properties) {
  if (!properties || typeof properties !== "object" || text(properties.policy) !== "asks") return null;
  return {
    enforced: isTrue(properties.enforced),
    close: listOf(properties.who_can_close, WHO, ["editors"]),
    reopen: listOf(properties.who_can_reopen, WHO, ["editors"]),
    reason: isTrue(properties.reason_required),
    leaveReason: isTrue(properties.left_for_you_needs_reason),
    // A misspelled name leaves the two closest: a typo never opens an approval up.
    escalationWithdrawals: isTrue(properties.escalation_withdrawals),
    approvals: properties.approvals_closed_by === undefined ? ["editors"] : listOf(properties.approvals_closed_by, WHO, CLOSEST),
    unanswered: unansweredOf(properties),
    answerMinutes: answerMinutesOf(properties.bots_answer_within_minutes),
  };
}

/** The names `actor` goes by: a bot's mail name alone, or a person's account id and handles. */
const selvesOf = ({ bot = null, person = null, names = [] }) => (bot !== null ? [bot] : [person, ...names]).filter(text);

/** Whether `actor` is the one a name on the ask means: themselves, or the holder of the position it names. */
function isParty(chart, actor, name) {
  if (!text(name)) return false;
  const selves = selvesOf(actor);
  return selves.includes(name) || selves.includes(recipientSeat(chart?.seats ?? [], name)?.actor);
}

/** Which of `WHO` the actor is for this ask, `editors` aside. */
function partOf(chart, ask, actor, who, now) {
  if (who === "asker") return isParty(chart, actor, ask.from);
  if (who === "person_asked") return isParty(chart, actor, ask.position) || isParty(chart, actor, ask.owedBy);
  if (!chart) return false;
  const seats = chart.seats;
  if (who === "managers") {
    const asker = recipientSeat(seats, ask.from);
    return asker !== null && above(seats, asker).some((seat) => selvesOf(actor).includes(seat.actor));
  }
  return who === "assistants" && assists(chart, ask, actor, now);
}

/** Whether the actor is a bot that acts for the person asked: it holds their `mail` or `obligations` power. */
function assists(chart, ask, actor, now) {
  if (!chart || !actor.bot) return false;
  const asked = recipientSeat(chart.seats, ask.position) ?? recipientSeat(chart.seats, ask.owedBy);
  if (asked === null) return false;
  const positions = chart.seats.map((seat) => ({ ...seat, parent: seat.parent ?? null, areas: seat.areas ?? [] }));
  return ["mail", "obligations"].some((power) => assistantsWithPower(positions, chart.links ?? [], asked.id, power, now).some((seat) => seat.actor === actor.bot));
}

/**
 * Why the policy says no, or null. Pure: the policy, the chart (or null when it can't be read), the ask and who acts.
 *
 * @param {{ from?: string|null, owedBy?: string|null, position?: string|null, approval?: boolean }} ask
 * @param {{ op: "close"|"answer"|"reopen"|"leave", bot?: string|null, person?: string|null, names?: string[], reason?: string|null }} actor
 *   `bot` is null when a person acts for themselves; a bot acting for `person` is judged as the bot it is
 * @returns {{ setting: string, say: string } | null}
 */
export function askRefusal(policy, chart, ask, actor, now = Date.now()) {
  if (!policy) return null;
  const is = (list) => list.includes("editors") || list.some((who) => partOf(chart, ask, actor, who, now));
  const names = (list) => list.map((who) => WHO_WORDS[who]).filter(Boolean).join(" or ");
  const instead = "Leave it open, or ask one of them to close it";
  if (actor.op === "leave") return policy.leaveReason && !text(actor.reason) ? { setting: "left_for_you_needs_reason", say: "leaving an ask to someone needs a reason. Leave it again and say why" } : null;
  // A delegated withdrawal can only stand in for a party the policy
  // already permits. Never extend this to answers or formal review votes.
  const party = name => {
    if (!name?.startsWith("@")) return recipientSeat(chart.seats, name)?.id;
    const seats = chart.seats.filter(s => s.kind === "human" && s.handle === name);
    return seats.length === 1 ? seats[0].id : null;
  };
  const delegated = () => actor.op === "close" && actor.withdrawal === true && ask.source === "mail" && !!actor.bot &&
    chart?.delegates?.some(({ seat, bot }) => bot === actor.bot && (
      (policy.approvals.includes("person_asked") && party(ask.position ?? ask.owedBy) === seat) ||
      (policy.approvals.includes("asker") && party(ask.from) === seat)
    ));
  const escalated = policy.escalationWithdrawals && actor.op === "close" && actor.withdrawal && ask.source === "mail" &&
    ((actor.driven && !actor.bot && ask.escalatedToMe) ||
      (actor.bot && chart?.delegates?.some(({ seat, bot }) => bot === actor.bot && ask.escalatedSeats?.includes(seat))));
  if (actor.op !== "reopen" && ask.approval === true && !is(policy.approvals) && !delegated() && !escalated)
    return { setting: "approvals_closed_by", say: `this ask is an approval, so only ${names(policy.approvals)} can ${actor.op} it. ${actor.op === "answer" ? "Leave it for them, and start a new thread if you have something to add" : instead}` };
  if (actor.op === "close" && !is(policy.close)) return { setting: "who_can_close", say: `only ${names(policy.close)} can close this ask. ${instead}` };
  if (actor.op === "reopen" && !is(policy.reopen)) return { setting: "who_can_reopen", say: `only ${names(policy.reopen)} can reopen this ask. Ask one of them to` };
  if (actor.op === "close" && policy.reason && !text(actor.reason)) return { setting: "reason_required", say: "closing an ask needs a reason. Close it again and say why" };
  return null;
}

function log(event, fields) {
  try {
    console.warn(JSON.stringify({ event, ...fields }));
  } catch {
    // Logging never breaks the answer.
  }
}

/**
 * The workspace's policy, read once for one act. `refuse(ask, actor)` is null to let it through, or the words to show.
 * Asked after the caller has checked that the actor may edit the ask's note.
 */
export async function readAskPolicy(store) {
  const props = await factProps(store, ASK_POLICY_PATHS);
  // The new home first; the old top-level `policies/` only when the new home has none.
  // A policy that could not be read is not "no policy": an approval waits for a read that works, the rest go through.
  if (props === null && typeof store?.treeFacts === "function") {
    const strict = askPolicyOf({ policy: "asks", approvals_closed_by: [...CLOSEST] });
    return {
      refuse(ask, actor) {
        if (ask.approval !== true || askRefusal(strict, null, ask, actor) === null) return null;
        log("ask_policy_unread", { workspace: store.workspaceId ?? null, op: actor.op, approval: ask.approval === true });
        return `This ask is an approval, and the asks policy couldn't be read just now. Try again in a minute`;
      },
      assists: () => false,
    };
  }
  const at = ASK_POLICY_PATHS.find((path) => askPolicyOf(props?.get(path)?.props?.properties) !== null);
  if (at === undefined) return { refuse: () => null, assists: () => false };
  const policy = askPolicyOf(props.get(at).props.properties);
  const read = typeof store.objectBots?.position === "function" ? await store.objectBots.position("reach", { as: "ask-policy" }).catch(() => null) : null;
  const chart = read?.ok && Array.isArray(read.seats) ? read : null;
  return {
    refuse(ask, actor) {
      const no = askRefusal(policy, chart, ask, actor);
      if (no === null) return null;
      log(policy.enforced ? "ask_policy_refused" : "ask_policy_would_refuse", { workspace: store.workspaceId ?? null, op: actor.op, setting: no.setting, approval: ask.approval === true, bot: actor.bot ?? null });
      return policy.enforced ? `${no.say[0].toUpperCase()}${no.say.slice(1)} (${at}: ${no.setting})` : null;
    },
    /** Whether `actor` acts for the person this ask is on, so its answer would clear the ask for them. */
    assists: (ask, actor) => assists(chart, ask, actor, Date.now()),
  };
}

/** The minutes a bot has to answer another bot's ask here, or null: none set, or the policy could not be read. */
export async function answerMinutes(store) {
  const props = await factProps(store, ASK_POLICY_PATHS);
  const policies = ASK_POLICY_PATHS.map((path) => askPolicyOf(props?.get(path)?.props?.properties));
  return policies.find((policy) => policy !== null)?.answerMinutes ?? null;
}

/**
 * The same policy on a mail line sent the usual way (`tools/notes/mail.js`), so an ask is not closed around the act:
 * a `close` line in an ask's thread, and an assistant's reply in an approval's, which would answer it for its person.
 * Anyone else's reply clears nothing and is never judged. Null, or the words to refuse with.
 */
export async function mailAskRefusal(store, { events, root, mailKind, reason, actor }) {
  if (!root || !["close", "note", "ask", "interrupt"].includes(mailKind)) return null;
  const lines = events.filter((e) => e.kind === "mail" && (e.at === root || e.replyTo === root));
  const approval = lines.find((e) => e.approval === true) ?? null;
  const asked = approval ?? lines.find((e) => e.mailKind === "ask" || e.mailKind === "interrupt") ?? null;
  if (asked === null || (mailKind !== "close" && approval === null)) return null;
  const { refuse, assists } = await readAskPolicy(store);
  const ask = { source: "mail", from: asked.from, owedBy: asked.to, position: null, approval: approval !== null };
  const answers = mailKind !== "close";
  // The app's own Close on a thread has no box for a reason, so a person's close there is not refused for one.
  const given = actor.bot === null ? reason || "closed" : reason;
  if (answers && !assists(ask, actor)) return null;
  const no = refuse(ask, { ...actor, op: answers ? "answer" : "close", reason: answers ? null : given });
  return no === null ? null : `refused: ${no}`;
}
