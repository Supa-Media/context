/**
 * Who a bot may mail (Dev2, 2026-12-16 10:51 AM ET; `organization/policies/company/mail.md`, front matter `policy: mail_reach`).
 *
 * - A bot position may mail its own manager, anyone below it, its peers and anyone else in the chart, except a position
 *   above its manager (skip-level up). That one goes only as an escalation with a reason, and the sender's manager gets
 *   a copy.
 * - An assistant holding a person's `mail` power has that person's reach as well as its own (Billy for Sayo, Grok Bot
 *   for Seyi).
 * - People are never restricted as senders. A recipient that is not in the org chart is not judged.
 * - The note's `exceptions` (`{from, to}` or `"from -> to"`, each a position id, slug or bot mail name) always allow.
 *
 * Pure: the chart (seats read from the position notes, and `links`) and the note's front matter come in, a verdict goes out. Read on every send
 * (`tools/notes/mail.js`), so a chart change or a policy edit takes effect on the next line.
 */
import { assistantsWithPower } from "../organization/assistantPowers.js";
import { policyPaths } from "../organization/policyPaths.js";

/** Where the mail policy is: under `organization/policies/`, or the old top-level `policies/` (`policyPaths.js`). */
export const MAIL_POLICY_PATHS = policyPaths("company/mail.md");
export const MAIL_POLICY_PATH = MAIL_POLICY_PATHS[0];
const MAX_HOPS = 64;

const text = (value) => (typeof value === "string" ? value.trim() : "");

/**
 * The policy from the note's front matter, or null when the note is not a mail-reach policy. `enforced` is true only
 * for `enforced: true`; anything else (such as "advisory until …") means judge and warn, never refuse.
 */
export function reachPolicy(properties) {
  if (!properties || typeof properties !== "object") return null;
  if (text(properties.policy) !== "mail_reach") return null;
  const refuse = Array.isArray(properties.refuse) ? properties.refuse.map(text) : ["skip_level_up"];
  const exceptions = [];
  for (const each of Array.isArray(properties.exceptions) ? properties.exceptions : []) {
    if (each && typeof each === "object" && text(each.from) && text(each.to)) exceptions.push({ from: text(each.from), to: text(each.to) });
    else if (typeof each === "string" && each.includes("->")) {
      const [from, to] = each.split("->").map(text);
      if (from && to) exceptions.push({ from, to });
    }
  }
  const enforced = properties.enforced === true || text(properties.enforced).toLowerCase() === "true";
  return {
    enforced,
    skipLevelUp: refuse.includes("skip_level_up"),
    escalationNeedsReason: !Array.isArray(properties.escalation_requires) || properties.escalation_requires.map(text).includes("reason"),
    copyManager: properties.escalation_copies === undefined || text(properties.escalation_copies) === "own_manager",
    assistantsInherit: properties.assistants_inherit_reach !== false,
    exceptions,
  };
}

const seatOf = (seats, name) => seats.find((s) => s.id === name) ?? seats.find((s) => s.aliases?.includes(name)) ?? null;
const namesOf = (seat) => [seat.id, ...(seat.aliases ?? []), ...(seat.kind === "bot" && seat.actor ? [seat.actor] : [])];

/** The positions above `seat`, nearest first. */
export function above(seats, seat) {
  const byId = new Map(seats.map((s) => [s.id, s]));
  const chain = [];
  for (let at = seat.parent ? byId.get(seat.parent) : null, hops = 0; at && hops < MAX_HOPS; at = at.parent ? byId.get(at.parent) : null, hops += 1) {
    if (chain.includes(at)) break;
    chain.push(at);
  }
  return chain;
}

/**
 * The positions `bot` mails as: the bot positions it holds, and, when assistants inherit reach, every person's position
 * whose `mail` power it holds (`assistantPowers.js`).
 */
export function senderSeats({ seats, links }, bot, { now = Date.now(), assistantsInherit = true } = {}) {
  const own = seats.filter((s) => s.kind === "bot" && s.actor === bot);
  if (!assistantsInherit) return { own, held: [] };
  const positions = seats.map((s) => ({ ...s, parent: s.parent ?? null, areas: s.areas ?? [] }));
  const held = seats.filter((s) => s.kind === "human" && assistantsWithPower(positions, links ?? [], s.id, "mail", now).some((a) => a.actor === bot));
  return { own, held };
}

/** The recipient's position: a `role:` address, a position id or slug, or a bot's mail name. Null when not in the chart. */
export function recipientSeat(seats, to) {
  const name = text(to).replace(/^role:/, "");
  if (!name) return null;
  const byName = seatOf(seats, name);
  if (byName) return byName;
  const held = seats.filter((s) => s.actor && (s.actor === name || s.actor === "@" + name));
  return held.length === 1 ? held[0] : null;
}

/**
 * Every name a line from or to `seat` carries in a note's mail: its id and slugs (bare and as `role:`), its holder,
 * and the assistants holding its person's `mail` power, who write for it.
 */
export function namesInMail({ seats, links }, seat, now = Date.now()) {
  const names = new Set();
  for (const id of [seat.id, ...(seat.aliases ?? [])]) names.add(id).add("role:" + id);
  if (seat.actor) names.add(seat.actor);
  if (seat.kind === "human") {
    const positions = seats.map((s) => ({ ...s, parent: s.parent ?? null, areas: s.areas ?? [] }));
    for (const a of assistantsWithPower(positions, links ?? [], seat.id, "mail", now)) if (a?.actor) names.add(a.actor);
  }
  return names;
}

/**
 * Whether `bot` may mail `to` now: `{ok: true}`, `{ok: true, escalation: {copyTo}}` for an allowed escalation, or
 * `{ok: false, reason, from, to, instead}` where `instead` is the position to send it to (the sender's manager).
 * `escalation` is the reason the sender gave, or null; `thread` the lines of the thread this one answers, if any.
 */
export function reachVerdict(chart, policy, { bot, to, escalation = null, thread = [], now = Date.now() }) {
  if (!policy || !chart || !Array.isArray(chart.seats) || chart.seats.length === 0) return { ok: true };
  const target = recipientSeat(chart.seats, to);
  if (!target) return { ok: true };
  // Answering is not reaching: a reply in a thread the recipient already wrote in, or was written to in.
  if (thread.length) {
    const names = namesInMail(chart, target, now);
    if (thread.some((e) => names.has(e.from) || names.has(e.to))) return { ok: true };
  }
  const { own, held } = senderSeats(chart, bot, { now, assistantsInherit: policy.assistantsInherit });
  const mine = [...own, ...held];
  // A bot with no position in the chart is not judged here: the policy is about positions.
  if (mine.length === 0) return { ok: true };
  const targetNames = namesOf(target);
  for (const rule of policy.exceptions) {
    const fromHit = rule.from === bot || mine.some((s) => namesOf(s).includes(rule.from));
    if (fromHit && targetNames.includes(rule.to)) return { ok: true, exception: rule };
  }
  if (!policy.skipLevelUp) return { ok: true };
  // Skip-level up: the target is above the sender's manager. Any one position the bot mails as that may reach it is enough.
  const skipFrom = [];
  for (const seat of mine) {
    if (seat.id === target.id) return { ok: true };
    const chain = above(chart.seats, seat);
    const at = chain.findIndex((s) => s.id === target.id);
    if (at < 1) return { ok: true };
    skipFrom.push({ seat, manager: chain[0] });
  }
  // Every position it mails as sees the target as skip-level up. The one it escalates from is its own first, held next.
  const [{ seat, manager }] = skipFrom;
  const reason = text(escalation);
  if (reason !== "" || (escalation !== null && !policy.escalationNeedsReason)) {
    return { ok: true, escalation: { from: seat.id, reason, copyTo: policy.copyManager && manager.id !== target.id ? manager.id : null } };
  }
  return { ok: false, reason: escalation !== null ? "escalation-without-reason" : "skip-level-up", from: seat.id, to: target.id, instead: manager.id };
}

/** The refusal's words: why, and who to send it to instead. */
export function reachRefusal(verdict, { enforced = true } = {}) {
  const head = enforced ? "refused" : "would be refused once the mail policy is enforced";
  const why =
    verdict.reason === "escalation-without-reason"
      ? `an escalation to ${verdict.to} needs a reason`
      : `${verdict.to} is above your manager (${verdict.instead}), and ${verdict.from} mails past its manager only as an escalation`;
  return `${head}: ${why} (${MAIL_POLICY_PATH}). Send it to your manager instead: to: "role:${verdict.instead}", or, if it must go past them, send it again with mail.escalation: "<why it can't wait for ${verdict.instead}>", and ${verdict.instead} gets a copy`;
}
