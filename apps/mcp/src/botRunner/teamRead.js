/**
 * What everyone in a workspace may read of a bot that is somebody else's (Dev, 2026-12-27: "everyone see everything";
 * docs/decisions/app-and-console/bots-are-open.md): today's spend and limit, whether it is paused or at work, what is
 * wrong, its runs and tokens. Reads only: every change stays with the bot's own person (`appRoute.js` `runAct`).
 *
 * Left out, always: its model key or sign-in, the names of the accounts it runs on, the computer it runs on, and an
 * error's own text. The answer is built from the fields named here, so a new one is private until it is added.
 */

import { loadPrivacyState } from "../privacy/state.js";
import { canSee } from "../privacy/engine.js";
import { readsAsMember } from "../store/objectLookup.js";

const READS = new Set(["status", "live"]);

/** A plain read: with any other key it is a sign-in's or a harness's step, which is its person's. */
export const isTeamRead = (ask) => READS.has(ask.op) && Object.keys(ask).length === 2;

/** Whether `session` is a member's, never a group chat's or a guest's, and may see the bot's card. */
export async function teamSees(store, session, card) {
  if (session?.texChatId || session?.setupRead || store?.actor?.groupChat || !readsAsMember(session?.grantedGroups)) return false;
  const { rules, overrides, error } = await loadPrivacyState(store).catch(() => ({ error: true }));
  return !error && canSee(card.path, session.scope, rules, overrides);
}

const pick = (value, keys) => (value === null || typeof value !== "object" ? null : Object.fromEntries(keys.filter((key) => value[key] !== undefined).map((key) => [key, value[key]])));
const RUN = ["state", "spentUsd", "raisedUsd", "tokensIn", "tokensOut", "runsToday", "lastRunAt", "workspace", "unread"];
const HELPERS = ["limit", "started", "running", "peak", "failed", "models"];
const USED = ["model", "runs", "fresh", "cacheWrite", "cacheRead", "output", "hitRate", "usd"];

/** Its problem in words made here, from the kind and the one number: the runner's own can end in an error's text. */
function healthFor(health) {
  if (health?.ok !== false) return { ok: true };
  const count = (pattern) => /^\d{1,6}$/.exec(pattern.exec(health.words)?.[1] ?? "")?.[0] ?? null;
  const [runs, minutes] = [count(/^Its last (\d+) runs failed/), count(/^Its mail has waited (\d+) minutes/)];
  const words = {
    "no sign-in": "It has no model sign-in.",
    "no access": "Context couldn't sign it in.",
    failing: runs === null ? "Its runs are failing." : `Its last ${runs} runs failed.`,
    stuck: minutes === null ? "Its mail is waiting and no run has started." : `Its mail has waited ${minutes} minutes and no run has started.`,
  };
  return Object.hasOwn(words, health.why) ? { ok: false, why: health.why, words: words[health.why] } : { ok: false, why: "unknown", words: "Its person needs to look at it." };
}

/** An answer made for the bot's person, as anybody else in the workspace gets it. */
export function forTeam([body, status]) {
  if (status !== 200 || body.on === false) return [body, status];
  if (body.live !== undefined) return [{ on: true, live: { ...pick(body.live, ["running", "state", "lastRunAt", "elapsedMs", "queueLength"]), active: pick(body.live?.active ?? null, ["harness", "model"]) } }, 200];
  const { run, waiting, place } = body;
  return [{
    on: true,
    theirs: true,
    run: {
      ...pick(run, RUN),
      lastError: null,
      health: healthFor(run.health),
      ...(run.helpers === undefined ? {} : { helpers: pick(run.helpers, HELPERS) }),
      ...(run.usageDays === undefined ? {} : { usageDays: Object.fromEntries(Object.entries(run.usageDays).map(([day, rows]) => [day, rows.map((row) => pick(row, USED))])) }),
    },
    ...(place === undefined ? {} : { computer: null, chosen: null, waiting, place: { ...pick(place, ["items", "dueAt", "since"]), wants: null, last: place.last === null ? null : { ...pick(place.last, ["at", "outcome"]), computer: null } } }),
  }, 200];
}
