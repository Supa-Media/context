/**
 * Mail the position, not the bot (Dev2, 2026-12-16: "they know they're not supposed to be mailing individually,
 * because I still see a lot of people mailing individually"). A bot that opens a new thread to another bot by its mail
 * name, when the org chart seats that bot in a position, is told the position and the call that mails it, so the
 * thread follows the job to whoever holds it next. Until SUPA-275 the line was still sent with that hint.
 *
 * Generic: the seats are read from the org chart (position notes) on the send (`ws.bots.position` "reach",
 * the read the mail-reach check makes), so a workspace with no chart, a recipient with no seat, a reply in a thread, a
 * person's own line and a line to a role, a project or everyone are never touched. Each hint is logged by names and
 * position ids only (`mail_named_seated_bot`), so how often bots still mail by name can be counted.
 *
 * SUPA-275 (b), Steve Jobs for Hermes, 2026-12-21 (brief `projects/context-mail-bot-named-routing/brief.md`): that new
 * line is now refused with the same hint (`seatedBotVerdict`), wherever it is written. Sent by name it lands in the bot
 * pair note, not the position's conversation, so when the seat changes hands or its bot is dark the ask never follows
 * the job and was lost (Hermes counted 5). People are never refused. The deployment's off switch is
 * `CONTEXT_MAIL_SEAT_REFUSE=off`, which sends the line again with the hint; remove it a week after it ships.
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
      ? "Whoever holds the seat next gets the thread. This line was not sent: a new thread to a seated bot by name never follows the job. Send it to the position, or answer an existing thread with reply_to. Personal feedback to this one bot, or its own failed run, goes as a private DM: add private: true."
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

/** A seat position mail can reach: `pos-N`, as `mailPosition.js` takes. */
const NUMBERED = /^pos-[1-9]\d*$/;

/** Whether the deployment left the SUPA-275 refusal on: anything but `CONTEXT_MAIL_SEAT_REFUSE=off`. */
export const seatRefusalOn = (env) => String(env?.CONTEXT_MAIL_SEAT_REFUSE ?? "").trim().toLowerCase() !== "off";

/**
 * SUPA-275 (b): `null`, `{error}` refusing a bot's new line to a seated bot by name, or `{warn}` (the hint) when the
 * deployment turned the refusal off or the bot holds a seat with no pos-N (which position mail can't reach). The same
 * cases pass as for the hint: a reply, a person's line, an unseated bot, a line to a role, a project or everyone, and an
 * unreadable chart are never refused. Logged as `mail_named_seated_refused` (or `mail_named_seated_bot` for the hint),
 * by names and position ids only.
 *
 * @param {object} store
 * @param {{bot: string|null, to: string, root: string|null}} line
 */
export async function seatedBotVerdict(store, line) {
  const found = await heldSeats(store, line);
  if (found === null) return null;
  // Position mail takes numbered seats only (`mailPosition.js`): a bot holding a seat with no pos-N (a chief engineer,
  // a builder, a closer) can't be mailed by role, so refusing its name would leave a new thread no way in.
  if (!seatRefusalOn(store?.env) || !found.held.every((seat) => NUMBERED.test(text(seat.id)))) {
    logSeated(store, "mail_named_seated_bot", line, found);
    return { warn: seatHintText(line.to, found.held) };
  }
  logSeated(store, "mail_named_seated_refused", line, found);
  return { error: `refused: ${seatHintText(line.to, found.held, { refused: true })}` };
}
