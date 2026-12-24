/**
 * Reliable human asks (SUPA-309). Three parts that work as one pipeline:
 *
 * 1. How a run starts (`fastPath`): a person's urgent line, or an ask a run left unanswered, starts a run scoped to
 *    that person's open threads only: no hourly sweep, no bot-to-bot backlog, no helpers. Everything else queued waits
 *    for a follow-up run, which is queued when the fast run ends, so nothing is dropped.
 * 2. What counts as done (`work.mjs` `owedOf`): an ask from a person is answered only when its row leaves the bot's
 *    work list in Context, which takes a reply, an acknowledgement or a close. A run that read it and recorded it
 *    without one dropped it, and the run's final inbox read lists it as owed.
 * 3. Whether a run may end quietly (`settleOwed`): owed asks queue a narrow continuation scoped to their threads, at
 *    most `OWED_RETRY_CAP` runs per ask and `OWED_STREAK_CAP` in a row, so a broken bot can't loop.
 *
 * Measured on Dec 23, 2026: Torvalds woke 10 seconds after three urgent lines from its owner into a 28-minute mixed
 * sweep (15 helpers, about $19.51), read all three threads, answered none, and parked, because the runner only looked
 * for mail that arrived after the run's last inbox read.
 *
 * The kill switch is the runner Worker's `RELIABLE_ASKS` variable: on unless it is "off" or "0". Off, runs start and
 * end exactly as before.
 */

/** Runs one owed ask may get before the runner stops retrying it (it stays in the bot's work list in Context). */
export const OWED_RETRY_CAP = 3;
/** Narrow continuations in a row, whatever their asks: a box that names a new ask every run still stops. */
export const OWED_STREAK_CAP = 6;
/** Owed asks taken from one run's report. */
export const MAX_OWED = 10;
const MAX_TRIES_KEPT = 50;

import { PERSON, fromPerson } from "./personFirst.mjs";

const PATHLIKE = /^[^\0\n\r]{1,300}$/;

/** On unless the runner Worker's RELIABLE_ASKS is "off" or "0". */
export function reliableAsksOn(env) {
  const value = env?.RELIABLE_ASKS;
  return value !== "off" && value !== "0";
}

/** What reaches the container as RELIABLE_ASKS: only "1" or "0". */
export function reliableAsksOf(env) {
  return reliableAsksOn(env) ? "1" : "0";
}

/** A queued item that is a person's urgent line (`personFirst.mjs` `fromPerson`), or an ask a run left owed. */
export function isPersonAsk(item) {
  if (item?.unified !== "1") return false;
  if (item.type === "owed") return true;
  return item.urgency === "urgent" && fromPerson(item);
}

/**
 * A person's line still queued as a run ends: it arrived with no wake of its own (its sender's wakes were used up, or
 * one had just run) to join a run that was already closing. It missed that run, so it starts the next one now, as a
 * fast run, instead of waiting out the batch window (Torvalds, Dec 23, 2026, 8:49 PM ET: 5 minutes). Never `human`, so
 * it gets nothing past the daily limit.
 */
export function missedRun(item) {
  return item?.unified === "1" && item.urgency !== "urgent" && fromPerson(item) ? { ...item, urgency: "urgent" } : item;
}

/**
 * The scope of a fast run: the people whose lines woke it and the exact threads it owes. A work row is in scope when
 * it names one of those people or sits in an exact triggering thread (`work.mjs` `inScope`).
 */
export function scopeOf(items) {
  const people = new Set();
  const threads = new Map();
  for (const item of items) {
    if (PERSON.test(item?.from ?? "")) people.add(item.from.toLowerCase());
    if (typeof item?.note === "string" && PATHLIKE.test(item.note)) {
      const thread = typeof item.thread === "string" && PATHLIKE.test(item.thread) ? item.thread : "";
      threads.set(item.note + "#" + thread, [item.note, thread]);
    }
  }
  return { people: [...people].slice(0, 20), threads: [...threads.values()].slice(0, 20) };
}

/**
 * How a run starts. With person asks queued on a unified run, only they go in, with their scope; the rest stays queued
 * for the follow-up run. Otherwise the whole queue goes in, as before.
 */
export function fastPath(queue, { on = true, unified = false } = {}) {
  const list = Array.isArray(queue) ? queue : [];
  if (!on || !unified) return { asks: list, scope: null };
  const people = list.filter(isPersonAsk);
  return people.length ? { asks: people, scope: scopeOf(people) } : { asks: list, scope: null };
}

/** An ask's retry key: its thread at its version, so a new line from the person in the same thread starts again. */
const askKey = (ask, version = "") => ask.note + "#" + (ask.thread ?? "") + "#" + version;
const VERSION = /^[A-Za-z0-9_-]{1,64}$/;

/** One owed line from the box, checked: the box is untrusted, so only paths, a thread and a handle survive. */
function owedOf(item) {
  if (item?.type !== "owed" || typeof item.note !== "string" || !PATHLIKE.test(item.note)) return null;
  const owed = { type: "owed", unified: "1", urgency: "urgent", note: item.note };
  if (typeof item.thread === "string" && PATHLIKE.test(item.thread)) owed.thread = item.thread;
  if (PERSON.test(item.from ?? "")) owed.from = item.from;
  return owed;
}

/**
 * The exit gate. `leftover` is what the box left (`leftoverCommand`); owed lines are taken out of it, so the rest is
 * judged as before (`continuation.js`). Each owed ask under its cap becomes one narrow continuation item; one past it
 * is given up on and logged. `tries` (per ask) and `streak` (narrow runs in a row) are kept by the Durable Object.
 * A fast run also queues the follow-up run for the work it left out (`followUp`).
 */
export function settleOwed({ on = true, run = {}, leftover = [], tries = {}, streak = 0 } = {}) {
  const list = Array.isArray(leftover) ? leftover : [];
  const rest = list.filter((item) => item?.type !== "owed");
  if (!on || !run.unified) return { leftover: rest, items: [], tries: {}, streak: 0, gaveUp: 0, owed: 0, followUp: false };
  const seen = new Map();
  for (const item of list) {
    const owed = owedOf(item);
    const key = owed && askKey(owed, VERSION.test(item.version ?? "") ? item.version : "");
    if (owed && !seen.has(key) && seen.size < MAX_OWED) seen.set(key, owed);
  }
  const before = tries && typeof tries === "object" ? tries : {};
  const next = {};
  const items = [];
  let gaveUp = 0;
  for (const [key, owed] of seen) {
    const count = (Number.isSafeInteger(before[key]) ? before[key] : 0) + 1;
    next[key] = count;
    if (count > OWED_RETRY_CAP) gaveUp += 1;
    else items.push(owed);
  }
  // An ask no longer owed was answered: its count goes. Bounded, so the map can't grow without end.
  const kept = Object.fromEntries(Object.entries(next).slice(-MAX_TRIES_KEPT));
  const runs = items.length ? (Number.isSafeInteger(streak) ? streak : 0) + 1 : 0;
  const stopped = runs > OWED_STREAK_CAP;
  return {
    leftover: rest,
    items: stopped ? [] : items,
    tries: kept,
    streak: stopped ? 0 : runs,
    gaveUp: gaveUp + (stopped ? items.length : 0),
    owed: seen.size,
    followUp: Boolean(run.scope),
  };
}

/** The follow-up a fast run leaves for the queued background and bot work: a fresh, full check against Context. */
export const FOLLOW_UP = Object.freeze({ type: "continuation", unified: "1" });
