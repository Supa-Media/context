/**
 * WHO OWNS A TURN, AND WHAT IT ALREADY DID (SUPA-367, `docs/decisions/app-and-console/one-kind-of-bot.md`).
 *
 * A turn moves to a backup when the engine or the computer it runs on fails. Two runs can then be alive at once, so the
 * chat's own Durable Object keeps one record per turn: which attempt holds the lease, and everything any attempt sent
 * or ran. Only the lease holder may send or write, each send and tool call carries the key it is recorded under, and a
 * new attempt is given `did` and goes on from there instead of doing it again.
 *
 *   { turn, attempt, step, leaseUntil, did: [{ key: "<turn>:<n>", kind, name, repeatable }] }
 *
 * `repeatable: false` is a step nobody can take back (a sent email): there is no automatic retry after one.
 *
 * Pure, with no imports. Keeping the record and handing over the lease are the chat object's, in Tex.
 */
"use strict";

/** Where an attempt runs, in backup order. */
const TURN_STEPS = Object.freeze(["computer", "other-computer", "box", "model"]);
const DID_KINDS = Object.freeze(["send", "tool"]);
const MAX_TURN_ID = 256;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isTurnId = (value) => typeof value === "string" && value !== "" && value.length <= MAX_TURN_ID;
const isCount = (value) => Number.isSafeInteger(value) && value >= 1;

/** The key of a turn's `n`th send or tool call, counted from 1 over every attempt. */
function didKey(turn, n) {
  if (!isTurnId(turn) || !isCount(n)) throw new TypeError("not a turn, or not a count from 1");
  return `${turn}:${n}`;
}

/** Whether `key` is one of `turn`'s own. */
function isKeyOf(turn, key) {
  return isTurnId(turn) && typeof key === "string" && key.startsWith(`${turn}:`) && /^[1-9]\d{0,14}$/.test(key.slice(turn.length + 1));
}

/**
 * The record as data, or null when any part of it can't be read. Never part of one: an attempt that goes on from a
 * record missing a line would do that line again.
 */
function turnOwnerOf(value) {
  if (!isObject(value) || !isTurnId(value.turn) || !isCount(value.attempt) || !TURN_STEPS.includes(value.step)) return null;
  if (!Number.isFinite(value.leaseUntil) || value.leaseUntil < 0 || !Array.isArray(value.did)) return null;
  const keys = new Set();
  const did = [];
  for (const each of value.did) {
    if (!isObject(each) || !isKeyOf(value.turn, each.key) || keys.has(each.key)) return null;
    if (!DID_KINDS.includes(each.kind) || typeof each.name !== "string" || typeof each.repeatable !== "boolean") return null;
    keys.add(each.key);
    did.push({ key: each.key, kind: each.kind, name: each.name, repeatable: each.repeatable });
  }
  return { turn: value.turn, attempt: value.attempt, step: value.step, leaseUntil: value.leaseUntil, did };
}

/** Whether `attempt` of `turn` may send or write now. False for a record that can't be read. */
function holdsLease(record, turn, attempt, now) {
  const owner = turnOwnerOf(record);
  return owner !== null && owner.turn === turn && owner.attempt === attempt && Number.isFinite(now) && now < owner.leaseUntil;
}

module.exports = { TURN_STEPS, DID_KINDS, didKey, isKeyOf, turnOwnerOf, holdsLease };
