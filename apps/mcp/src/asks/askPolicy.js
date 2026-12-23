/**
 * Who may close, answer or reopen an ask (Seyi, 2026-12-22 11:05 PM ET: "make ask policies a first party thing as well
 * with enforcable fields"). The policy is a note in the workspace, `organization/policies/company/asks.md`, front
 * matter `policy: asks`, read on every act as the mail policy is (`mail/mailReach.js`).
 *
 * - No note, or one with `policy` set to anything else: nothing is refused. Whoever can edit the note an ask lives in
 *   can close it, and that check is the caller's, made before this one, so a policy only ever narrows it.
 * - `enforced: true` refuses. Any other value logs what it would have refused and lets it through.
 * - `who_can_close`, `who_can_reopen`, `protected_closed_by`: lists of `editors` (anyone who can edit the note),
 *   `asker`, `person_asked`, `managers` (above the asker in the chart) and `assistants` (holding the `obligations`
 *   power for the person asked).
 * - `protected`: kinds of ask, as the sender marked them, that only `protected_closed_by` may close. An answer clears an
 *   ask too, so it is held to the same list. Nothing is guessed from an ask's words.
 *
 * A person's standing rules for their asks (`ask-rules/`) are another thing: they choose which asks to close, and this
 * says who may. A rule's close is judged here like any other, so the policy wins.
 */
import { factProps } from "../tree/facts.js";
import { above, recipientSeat } from "../mail/mailReach.js";
import { assistantsWithPower } from "../projects/assistantPowers.js";
import { policyPaths } from "../projects/policyPaths.js";

/** Where the asks policy is: under `organization/policies/`, or the old top-level `policies/`. */
export const ASK_POLICY_PATHS = policyPaths("company/asks.md");
export const ASK_POLICY_PATH = ASK_POLICY_PATHS[0];
/** What a sender may mark an ask as. */
export const ASK_MARKS = Object.freeze(["safety", "privacy", "spending", "hold", "failed_qa"]);
const WHO = Object.freeze(["editors", "asker", "person_asked", "managers", "assistants"]);
const WHO_WORDS = { asker: "whoever asked", person_asked: "the person it's on", managers: "a manager of whoever asked", assistants: "the assistant of the person it's on" };
const MARK_WORDS = { safety: "a safety check", privacy: "a privacy check", spending: "a spending check", hold: "a HOLD", failed_qa: "a failed QA" };

const text = (value) => (typeof value === "string" ? value.trim() : "");
const isTrue = (value) => value === true || text(value).toLowerCase() === "true";

/** A setting's list, or `fallback` where it is left out or holds a word that is not one of `allowed`. */
function listOf(value, allowed, fallback) {
  if (value === undefined || value === null) return fallback;
  const list = (Array.isArray(value) ? value : [value]).map((each) => text(each).toLowerCase());
  return list.every((each) => allowed.includes(each)) ? list : fallback;
}

/** The policy from a note's front matter, or null when the note is not an asks policy. */
export function askPolicyOf(properties) {
  if (!properties || typeof properties !== "object" || text(properties.policy) !== "asks") return null;
  return {
    enforced: isTrue(properties.enforced),
    close: listOf(properties.who_can_close, WHO, ["editors"]),
    reopen: listOf(properties.who_can_reopen, WHO, ["editors"]),
    reason: isTrue(properties.reason_required),
    // A misspelled kind protects every kind, and a misspelled name leaves the two closest: a typo never opens one up.
    marks: listOf(properties.protected, ASK_MARKS, properties.protected === undefined ? [] : [...ASK_MARKS]),
    markedBy: listOf(properties.protected_closed_by, WHO, ["person_asked", "asker"]),
  };
}

/** Whether `actor` is the one a name on the ask means: themselves, or the holder of the position it names. */
function isParty(chart, actor, name) {
  if (!text(name)) return false;
  const self = actor.bot ?? actor.person;
  if (!self) return false;
  if (name === self) return true;
  return recipientSeat(chart?.seats ?? [], name)?.actor === self;
}

/** Which of `WHO` the actor is for this ask, `editors` aside. */
function partOf(chart, ask, actor, who, now) {
  if (who === "asker") return isParty(chart, actor, ask.from);
  if (who === "person_asked") return isParty(chart, actor, ask.position) || isParty(chart, actor, ask.owedBy);
  if (!chart) return false;
  const seats = chart.seats;
  if (who === "managers") {
    const asker = recipientSeat(seats, ask.from);
    const self = actor.bot ?? actor.person;
    return asker !== null && above(seats, asker).some((seat) => Boolean(self) && seat.actor === self);
  }
  if (who === "assistants" && actor.bot) {
    const asked = recipientSeat(seats, ask.position) ?? recipientSeat(seats, ask.owedBy);
    const positions = seats.map((seat) => ({ ...seat, parent: seat.parent ?? null, areas: seat.areas ?? [] }));
    return asked !== null && assistantsWithPower(positions, chart.links ?? [], asked.id, "obligations", now).some((seat) => seat.actor === actor.bot);
  }
  return false;
}

/**
 * Why the policy says no, or null. Pure: the policy, the chart (or null when it can't be read), the ask and who acts.
 *
 * @param {{ from?: string|null, owedBy?: string|null, position?: string|null, mark?: string|null }} ask
 * @param {{ op: "close"|"answer"|"reopen", bot?: string|null, person?: string|null, reason?: string|null }} actor
 *   `bot` is null when a person acts for themselves; a bot acting for `person` is judged as the bot it is
 * @returns {{ setting: string, say: string } | null}
 */
export function askRefusal(policy, chart, ask, actor, now = Date.now()) {
  if (!policy) return null;
  const is = (list) => list.includes("editors") || list.some((who) => partOf(chart, ask, actor, who, now));
  const names = (list) => list.map((who) => WHO_WORDS[who]).filter(Boolean).join(" or ");
  const instead = `Leave it open, or ask one of them to close it`;
  if (actor.op !== "reopen" && ask.mark && policy.marks.includes(ask.mark) && !is(policy.markedBy))
    return { setting: "protected", say: `this ask is ${MARK_WORDS[ask.mark]}, so only ${names(policy.markedBy)} can ${actor.op} it. ${instead}` };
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
  // A policy that could not be read is not "no policy": a marked ask waits for a read that works, the rest go through.
  if (props === null && typeof store?.treeFacts === "function") {
    const strict = askPolicyOf({ policy: "asks", protected: ASK_MARKS });
    return {
      refuse(ask, actor) {
        if (askRefusal(strict, null, ask, actor) === null) return null;
        log("ask_policy_unread", { workspace: store.workspaceId ?? null, op: actor.op, mark: ask.mark ?? null });
        return `refused: this ask is ${MARK_WORDS[ask.mark]}, and the asks policy couldn't be read just now. Try again in a minute`;
      },
    };
  }
  const at = ASK_POLICY_PATHS.find((path) => askPolicyOf(props?.get(path)?.props?.properties) !== null);
  if (at === undefined) return { refuse: () => null };
  const policy = askPolicyOf(props.get(at).props.properties);
  const read = typeof store.objectBots?.position === "function" ? await store.objectBots.position("reach", {}).catch(() => null) : null;
  const chart = read?.ok && Array.isArray(read.seats) ? read : null;
  return {
    refuse(ask, actor) {
      const no = askRefusal(policy, chart, ask, actor);
      if (no === null) return null;
      log(policy.enforced ? "ask_policy_refused" : "ask_policy_would_refuse", { workspace: store.workspaceId ?? null, op: actor.op, setting: no.setting, mark: ask.mark ?? null, bot: actor.bot ?? null });
      return policy.enforced ? `refused: ${no.say} (${at}, ${no.setting})` : null;
    },
  };
}
