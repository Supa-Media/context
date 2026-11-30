/**
 * The pure half of getting the person's attention (`agent/attention.js`; docs/decisions/texting-assistant/attention.md):
 * the settings in `tex/attention.md`, whether a ping is held, and how one is logged in `tex/attention/YYYY-MM-DD.md`.
 * The gateway's `notify_me` (`tools/attention.js`) and Tex's check-in delivery both read and write the log by these,
 * so neither imports the other.
 */

const { clock, dayOf, longDate } = require("./jobLogEntries.cjs");

const ATTENTION_FOLDER = "tex/attention";
const ATTENTION_SETTINGS_PATH = "tex/attention.md";

const MAX_MUTED = 30;

const URGENCIES = ["emergency", "asked", "fyi"];
/**
 * How much the person wants to hear, from least to most. `emergencies`: only
 * those. `strict` (the default): emergencies and what they asked to be told.
 * `relaxed`: anything an agent thinks they would want.
 */
const TOLERANCES = ["emergencies", "strict", "relaxed"];
const DEFAULT_TOLERANCE = "strict";

const LETS_THROUGH = {
  emergencies: new Set(["emergency"]),
  strict: new Set(["emergency", "asked"]),
  relaxed: new Set(["emergency", "asked", "fyi"]),
};

const MAX_MESSAGE_CHARS = 300;
const MAX_WHY_CHARS = 200;
function unquote(value) {
  return value.trim().replace(/^["']|["']$/g, "").trim();
}

/** `[a, b]` or `a, b` as a list of lowercased words. */
function listOf(value) {
  const inner = value.trim().replace(/^\[|\]$/g, "");
  return inner
    .split(",")
    .map((word) => unquote(word).toLowerCase())
    .filter((word) => word !== "" && word.length <= 60)
    .slice(0, MAX_MUTED);
}

/**
 * `tex/attention.md` read as settings. A note that is missing, unreadable or
 * says something unknown is the defaults: strict, nothing muted, not paused.
 */
function readAttentionSettings(text) {
  const raw = typeof text === "string" ? text.replace(/^\ufeff/, "") : "";
  const lines = raw.split(/\r?\n/);
  const settings = { tolerance: DEFAULT_TOLERANCE, mute: [], paused: false };
  if (lines[0]?.trim() !== "---") return settings;
  const end = lines.findIndex((line, i) => i > 0 && (line.trim() === "---" || line.trim() === "..."));
  if (end < 0) return settings;
  for (const line of lines.slice(1, end)) {
    const match = /^\s*(tolerance|mute|paused)\s*:\s*(.*?)\s*$/i.exec(line);
    if (!match) continue;
    const key = match[1].toLowerCase();
    const value = match[2];
    if (key === "tolerance" && TOLERANCES.includes(unquote(value).toLowerCase())) settings.tolerance = unquote(value).toLowerCase();
    if (key === "mute") settings.mute = listOf(value);
    if (key === "paused") settings.paused = /^(true|yes|on)$/i.test(unquote(value));
  }
  return settings;
}

/** The muted word a ping contains, or null. Whole words only, so "ci" never mutes "decision". */
function mutedWord(settings, ...texts) {
  const haystack = ` ${texts.filter(Boolean).join(" ").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  for (const word of settings.mute) {
    const needle = ` ${word.replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
    if (needle.trim() !== "" && haystack.includes(needle)) return word;
  }
  return null;
}

/**
 * Why a ping is held rather than texted, or null when it goes. Decided here
 * from the person's own settings, never by the agent asking.
 */
function heldBecause(settings, { urgency, message, why, from }) {
  if (settings.paused) return "paused";
  if (!LETS_THROUGH[settings.tolerance].has(urgency)) return `held: ${settings.tolerance}`;
  if (urgency !== "emergency") {
    const word = mutedWord(settings, message, why, from);
    if (word !== null) return `muted: ${word}`;
  }
  return null;
}

/** One line, no Markdown that could fake a log line, within `max`. */
function oneLine(text, max) {
  const flat = String(text ?? "")
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\*\*/g, "")
    .trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** A short id for one ping: what the log marks texted. */
function pingId() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `p_${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Today's log: `tex/attention/2026-10-17.md`, dated in their zone. */
function attentionPath(now, timeZone) {
  return `${ATTENTION_FOLDER}/${dayOf(now, timeZone)}.md`;
}

function attentionHeading(now, timeZone) {
  return (
    `# Agents asking for your attention, ${longDate(now, timeZone)}\n\n` +
    "Every time one of your agents asked Tex to text you, and what became of it. " +
    `Change how much you hear in \`${ATTENTION_SETTINGS_PATH}\` (\`tolerance: emergencies\`, \`strict\` or \`relaxed\`, ` +
    "`mute:` words, `paused: true`), or just tell Tex.\n"
  );
}

/** What became of a ping, as the log says it. `waiting` is the one delivery looks for. */
const WAITING = "waiting";

/** One ping's part of the day's log. */
function attentionEntry({ id, now, timeZone, from, urgency, message, why, status }) {
  const lines = [
    `## ${clock(now, timeZone)} · ${oneLine(from, 60)}`,
    "",
    `**Ping:** ${id} · ${urgency} · ${status}`,
    `**Message:** ${message}`,
  ];
  if (why) lines.push(`**Why:** ${why}`);
  return `${lines.join("\n")}\n`;
}

module.exports = { ATTENTION_FOLDER, ATTENTION_SETTINGS_PATH, URGENCIES, TOLERANCES, DEFAULT_TOLERANCE, MAX_MESSAGE_CHARS, MAX_WHY_CHARS, readAttentionSettings, mutedWord, heldBecause, oneLine, pingId, attentionPath, attentionHeading, WAITING, attentionEntry };
