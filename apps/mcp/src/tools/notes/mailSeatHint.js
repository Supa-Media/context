/**
 * Mail the position, not the bot (Dev2, 2026-12-16: "they know they're not supposed to be mailing individually,
 * because I still see a lot of people mailing individually"). A bot that opens a new thread to another bot by its mail
 * name, when the org chart seats that bot in a position, is told the position and the call that mails it, so the
 * thread follows the job to whoever holds it next. The line is still sent: this is a hint, not a refusal.
 *
 * Generic: the seats are read from the org chart (position notes) on the send (`ws.bots.position` "reach",
 * the read the mail-reach check makes), so a workspace with no chart, a recipient with no seat, a reply in a thread, a
 * person's own line and a line to a role, a project or everyone are never touched. Each hint is logged by names and
 * position ids only (`mail_named_seated_bot`), so how often bots still mail by name can be counted.
 *
 * SUPA-275 (b), Steve Jobs for Hermes, 2026-12-21: a new line to `inbox/mail/direct` that names a seated bot instead of
 * its position is refused with the same hint (`seatedBotRefusal`, called from `mailBotPair.js`). That line lands in a
 * bot pair note, not in the position's conversation, so the ask never follows the job and was being lost. A line
 * written in a bot's own mail folder keeps the hint only. The deployment's off switch is
 * `CONTEXT_MAIL_DIRECT_NAMED_REFUSAL=off`, which sends the line again with the hint.
 */
import areaBots from "../../../../../packages/shared/src/areaBots.cjs";
import mail from "../../../../../packages/shared/src/mail.cjs";

const { EVERYONE } = mail;
const { mailJoinName } = areaBots;

const text = (value) => (typeof value === "string" ? value.trim() : "");

/** A `to` that already names a role, a project, a person or nobody: nothing to hint. */
const notABotName = (to) => !to || to === EVERYONE || to.startsWith("role:") || to.startsWith("project:") || to.startsWith("@");

/**
 * The bot seats `to` holds in `seats` (the chart's seats, read from the position notes), matched by mail name. Pure.
 *
 * @param {object[]} seats
 * @param {string} to
 */
export function seatsOfBot(seats, to) {
  const name = mailJoinName(text(to));
  if (!name || !Array.isArray(seats)) return [];
  return seats.filter((seat) => seat?.kind === "bot" && mailJoinName(text(seat.actor)) === name);
}

/** The hint for a line to `to`, who holds `held`; `refused` when the line was not sent. Pure. */
export function seatHintText(to, held, { refused = false } = {}) {
  const label = (seat) => {
    const alias = Array.isArray(seat.aliases) ? seat.aliases.find((each) => text(each) !== "" && each !== seat.id) : null;
    return alias ? `${seat.id} (${alias})` : seat.id;
  };
  const target = held.length === 1 ? `role:${held[0].id}` : "role:<the position this work is for>";
  return (
    `hint: ${to} holds ${held.map(label).join(", ")}. Mail the position, not the bot, when the work belongs to the job: ` +
    `write { action: "mail", path: "inbox/mail/direct", args: { to: "${target}", kind: "ask", text, topic } }. ` +
    (refused
      ? "Whoever holds the seat next gets the thread. This line was not sent: a new line to inbox/mail/direct by a seated bot's name reaches no position."
      : "Whoever holds the seat next gets the thread; this line was still sent to the bot.")
  );
}

/**
 * `{held, version}`, the seats `to` holds, for a bot's new line that names a seated bot; else null: a person's line, a
 * reply, a line to a role, a project, everyone or the sender itself, an unseated bot and a chart that cannot be read.
 * Never throws.
 */
async function heldSeats(store, { bot, to, root }) {
  if (!bot || root || notABotName(text(to))) return null;
  if (mailJoinName(text(to)) === mailJoinName(text(bot))) return null;
  if (typeof store?.objectBots?.position !== "function") return null;
  try {
    const chart = await store.objectBots.position("reach", { by: bot });
    if (!chart?.ok) return null;
    const held = seatsOfBot(chart.seats, to);
    return held.length === 0 ? null : { held, version: chart.version ?? null };
  } catch {
    return null;
  }
}

/** Names and position ids only. */
function logSeated(store, event, { bot, to }, found) {
  try {
    console.log(JSON.stringify({ event, workspace: store.workspaceId ?? null, from: bot, to, positions: found.held.map((seat) => seat.id), chart: found.version }));
  } catch {
    // Logging never breaks the answer.
  }
}

/**
 * `null`, or the hint line for a bot's new line to another bot that holds a position. Never throws and never blocks
 * the send: a chart that cannot be read gives no hint.
 *
 * @param {object} store
 * @param {{bot: string|null, to: string, root: string|null}} line `bot` the sending bot's mail name (null for a person),
 *   `root` the thread this line answers (null for a new thread)
 */
export async function seatedBotHint(store, line) {
  const found = await heldSeats(store, line);
  if (found === null) return null;
  logSeated(store, "mail_named_seated_bot", line, found);
  return seatHintText(line.to, found.held);
}

/** Whether the deployment left the SUPA-275 refusal on (anything but `CONTEXT_MAIL_DIRECT_NAMED_REFUSAL=off`). */
export const directNamedRefusalOn = (env) => String(env?.CONTEXT_MAIL_DIRECT_NAMED_REFUSAL ?? "").trim().toLowerCase() !== "off";

/**
 * SUPA-275 (b): `null`, or the refusal for a bot's new line to `inbox/mail/direct` that names a seated bot instead of
 * its position. The same cases as the hint pass: a reply, a person's line, an unseated bot or an unreadable chart is
 * never refused. Logged as `mail_direct_named_seated_refused`, by names and position ids only.
 *
 * @param {object} store
 * @param {{bot: string|null, to: string, root: string|null}} line
 */
export async function seatedBotRefusal(store, line) {
  if (!directNamedRefusalOn(store?.env)) return null;
  const found = await heldSeats(store, line);
  if (found === null) return null;
  logSeated(store, "mail_direct_named_seated_refused", line, found);
  return `refused: ${seatHintText(line.to, found.held, { refused: true })}`;
}
