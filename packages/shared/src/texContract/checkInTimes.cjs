/**
 * WHEN TEX CHECKS IN, AS THE PERSON CHOSE IT (SUPA-289): the `check-in-times:` line of `tex/heartbeat.md`, such as
 * `check-in-times: 8:00 AM, 1:00 PM, 6:30 PM`, read and written one way by the app's Settings, the gateway, a text to
 * Tex and Tex's own schedule. No line, or one that can't be read, is the default: 10 AM, 2 PM and 6 PM.
 *
 * Times are minutes after midnight in the person's own zone, sorted, each once, one to six of them. A time inside quiet
 * hours is kept: that check-in waits until they end (`heldUntil`), and is never dropped.
 */

const { minutesOf } = require("./quietHoursWindow.cjs");

/** The note line that holds them. */
const CHECK_IN_TIMES_KEY = "check-in-times";
const DEFAULT_CHECK_IN_TIMES = Object.freeze([10 * 60, 14 * 60, 18 * 60]);
/** The most a day holds (the approved design, 2026-12-23). None is not a choice: check-ins off is how to stop them. */
const MAX_CHECK_IN_TIMES = 6;

/** Whether `value` is a list this file would write: one to six whole minutes of a day, in order, each once. */
function areCheckInTimes(value) {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= MAX_CHECK_IN_TIMES &&
    value.every((at, i) => Number.isInteger(at) && at >= 0 && at < 24 * 60 && (i === 0 || at > value[i - 1]))
  );
}

/** The times some words name (`8am, 1 pm and 18:30`), or null when any part is not a time, or there are none or too many. */
function readCheckInTimes(value) {
  if (typeof value !== "string") return null;
  const parts = value.trim().replace(/^["'[]+|["'\]]+$/g, "").split(/\s*(?:,|;|·|&|\band\b)\s*/i).filter((part) => part !== "");
  const times = parts.map(minutesOf);
  if (times.includes(null)) return null;
  const sorted = [...new Set(times)].sort((a, b) => a - b);
  return areCheckInTimes(sorted) ? sorted : null;
}

/** One time as people read it: `10:00 AM`. */
function sayCheckInTime(at) {
  const hour = Math.floor(at / 60);
  return `${hour % 12 === 0 ? 12 : hour % 12}:${String(at % 60).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

/** The times as the note keeps them: `10:00 AM, 2:00 PM, 6:00 PM`. */
function sayCheckInTimes(times) {
  return times.map(sayCheckInTime).join(", ");
}

/** When a check-in at `at` really goes, given a quiet window (`readQuietHours`): the window's end, or null when it isn't held. */
function heldUntil(at, window) {
  if (window === null || window === undefined) return null;
  const inside = window.from < window.until ? at >= window.from && at < window.until : at >= window.from || at < window.until;
  return inside ? window.until : null;
}

/** Whether words ask for the default times back. */
const asksForDefault = (value) => /^(default|reset|usual|normal)$/i.test(String(value ?? "").trim());

module.exports = {
  CHECK_IN_TIMES_KEY,
  DEFAULT_CHECK_IN_TIMES,
  MAX_CHECK_IN_TIMES,
  areCheckInTimes,
  readCheckInTimes,
  sayCheckInTime,
  sayCheckInTimes,
  heldUntil,
  asksForDefault,
};
