"use strict";

/**
 * A bot's card facts and its presence (agent mail v2, change 7; Seyi approved 2026-12-05 7:10 PM ET,
 * `projects/agent-mail-v2/doc.md` in the team's workspace): what each card states, and whether the bot is there.
 *
 * - **Runtime**: `loop` (it wakes itself on a schedule and checks its mail; cloud agents count as loop, since they
 *   can't take a webhook), `webhook` (Context calls it), or `runner` (the local Context runner on its person's
 *   computer). A card's `runtime:` wins; with none, a bot reached by webhook is `webhook` and any other is `loop`.
 * - **Cadence**: how often it checks, the card's `checks_every:` in minutes (`15`, `15 min`, `1 h`); 15 with none, the
 *   bots' check-in SLO (Dev2, 2026-12-08: a 5-minute check-in used up too much of a bot's usage, so a bot checking
 *   every 15 minutes read offline; 5 had been the default since 2026-11-27).
 * - **Owner** is the card's `belongs_to:` (`botFolders.cjs` `cardOwner`); **backup** is its `backup:`, a bot of the
 *   same owner only: a backup naming another person's bot is shown as refused, never used (the doc's privacy rule:
 *   nothing crosses principals).
 * - **Presence**: every check is a heartbeat. Three missed checks (no check for three of its cadences) is offline.
 *   A card that says `paused: true` (or `status: paused`) is paused, not offline, whatever its checks say.
 *
 * Pure and dependency-free beyond `botFolders.cjs`, so the gateway's orient and the app's bot page read the same
 * answer from the same card.
 */

const { cardOwner, findBotCard } = require("./botFolders.cjs");

const RUNTIMES = Object.freeze(["loop", "webhook", "runner"]);
/** Minutes between checks a card with no `checks_every:` is taken to keep. */
const DEFAULT_CHECK_MINUTES = 15;
/** Checks a bot may miss before it reads offline. */
const MISSED_FOR_OFFLINE = 3;
const MINUTE = 60_000;
/** The longest cadence a card may say: once a day. */
const MAX_CHECK_MINUTES = 24 * 60;

const word = (value) => (typeof value === "string" ? value.trim() : Array.isArray(value) ? String(value[0] ?? "").trim() : typeof value === "number" || typeof value === "boolean" ? String(value) : "");

/** A card's `runtime:` word, else its reach's: `webhook` for a bot reached by webhook, `loop` for any other. */
function botRuntime(props, reach) {
  const said = word(props?.runtime).toLowerCase();
  if (said === "loop" || said === "cloud" || said === "scheduled") return "loop";
  if (said === "webhook") return "webhook";
  if (said === "runner" || said === "local" || said === "local runner") return "runner";
  return word(reach).toLowerCase() === "webhook" ? "webhook" : "loop";
}

/**
 * A card's `checks_every:` in minutes: `15`, `15 min`, `15m`, `1 h`, `hourly`. The default (15) for none or for words
 * that aren't a time, so a typo never reads as "never checks".
 */
function checkMinutes(props) {
  const raw = word(props?.checks_every).toLowerCase();
  if (raw === "") return DEFAULT_CHECK_MINUTES;
  if (raw === "hourly") return 60;
  const match = /^(\d+(?:\.\d+)?)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours)?$/.exec(raw);
  if (match === null) return DEFAULT_CHECK_MINUTES;
  const minutes = Number(match[1]) * (match[2] !== undefined && match[2].startsWith("h") ? 60 : 1);
  if (!Number.isFinite(minutes) || minutes < 1) return DEFAULT_CHECK_MINUTES;
  return Math.min(Math.round(minutes), MAX_CHECK_MINUTES);
}

/** Whether the card says its bot is paused: `paused: true` (or yes), or `status: paused`. */
function isPaused(props) {
  const paused = word(props?.paused).toLowerCase();
  return paused === "true" || paused === "yes" || word(props?.status).toLowerCase() === "paused";
}

/** `15 min`, `1 h`, `90 min`. */
function cadenceWords(minutes) {
  return minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`;
}

/** How it wakes, in a few words: "Context calls its webhook", "Checks its mail every 15 min". */
function wakeWords(runtime, minutes) {
  if (runtime === "webhook") return "Context calls its webhook";
  if (runtime === "runner") return `The Context runner on its computer · checks every ${cadenceWords(minutes)}`;
  return `Checks its mail every ${cadenceWords(minutes)}`;
}

/** "Loop", "Webhook", "Local runner". */
function runtimeLabel(runtime) {
  return runtime === "webhook" ? "Webhook" : runtime === "runner" ? "Local runner" : "Loop";
}

/**
 * Its backup: `{name, card}` for a bot of the same owner, `{name, refused}` for one that isn't (another person's bot,
 * or no bot of that name), or null when the card names none. Never across principals.
 */
function backupOf(cards, card) {
  const raw = word(card?.props?.backup);
  if (raw === "") return null;
  const owner = cardOwner(card);
  const found = findBotCard(cards, raw, { owner });
  if (found !== null && "card" in found && found.card === card) return { name: raw, refused: "it can't back itself up" };
  if (found !== null && "card" in found && cardOwner(found.card) === owner && owner !== "") return { name: raw, card: found.card };
  const elsewhere = findBotCard(cards, raw);
  const why = elsewhere === null ? "no such bot" : `not ${owner || "its person"}'s bot`;
  return { name: raw, refused: why };
}

/**
 * Whether the bot is there: `{state, missed, lastAt}`.
 *   paused on its card                      → paused   (never offline)
 *   no check-in yet                         → never
 *   three of its cadences without a check   → offline
 *   otherwise                               → online   (missed counts the checks it is behind, 0 to 2)
 */
function presenceOf({ props, checkedAt, now, minutes = checkMinutes(props) }) {
  const lastAt = typeof checkedAt === "number" && Number.isFinite(checkedAt) ? checkedAt : null;
  if (isPaused(props)) return { state: "paused", missed: 0, lastAt };
  if (lastAt === null) return { state: "never", missed: 0, lastAt };
  const missed = Math.max(0, Math.floor((now - lastAt) / (minutes * MINUTE)));
  return { state: missed >= MISSED_FOR_OFFLINE ? "offline" : "online", missed, lastAt };
}

/** The window after a bot's last check before it reads offline, in ms. */
function offlineAfterMs(minutes) {
  return MISSED_FOR_OFFLINE * minutes * MINUTE;
}

module.exports = {
  RUNTIMES,
  DEFAULT_CHECK_MINUTES,
  MISSED_FOR_OFFLINE,
  botRuntime,
  checkMinutes,
  isPaused,
  cadenceWords,
  wakeWords,
  runtimeLabel,
  backupOf,
  presenceOf,
  offlineAfterMs,
};
