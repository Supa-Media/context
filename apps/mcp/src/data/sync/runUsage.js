/**
 * One hourly run of the Context usage source (`docs/decisions/data-and-metrics/usage-source.md`):
 * Context-wide activity, by person ids nobody can turn back into an account, written into the one workspace this
 * deployment's config names (`USAGE_WORKSPACE`, a slug; decided by the owner, 2026-11-25: "Only @supa, named in
 * gateway config"), in sheets only its owners can open (plus, where made, a totals-only one outside its folder, `usageCounts.js`): four of activity, the app's own vitals, one row per bug report people
 * sent, from the app or by texting Tex (decided by the owner, 2026-11-25: "user reported bugs going into a sheet"), and one row
 * per outbound connector call (`connector-calls.csv`, the Call success metric), from its own unsampled dataset, and
 * Tex onboarding's events and each recent sign-up's life rung (`onboarding.csv`, `rungs.csv`).
 *
 * Every run asks again:
 * 1. **That this deployment still names a usage workspace.** Unset, the source stops. (Which workspace was checked
 *    when it was armed, by its slug; the sync object is pinned to that workspace's id from then on.)
 * 2. **That the person who armed it is still an owner**, by the workspace object's own members.
 * 3. **That the source still is one**: its `about.md` by note id, in a source folder of the Data folder, saying
 *    `source: usage`.
 * 4. **That its sheets are owners only**, by both of the workspace's renderings (member and guest): each must
 *    be `private`, and none sealed. A core sheet anyone else could open stops the source before anything is read, so
 *    loosening a sheet or its folder never publishes a row. This holds for an optional sheet that is missing too: its
 *    path is checked before anything is read, and only then is it skipped. The optional performance and daily write reports are checked on
 *    every run, including a missing path, but an open or unreadable path withholds only its export and write: the core
 *    sheets still run and the run reports it as partial.
 *
 * Then it reads what happened since its last rows (`controlPlane.usageExport`), puts every account id through the
 * person MAC (`usage/person.js`), and merges each sheet by its key, as every sync does. No name, address, path or
 * word reaches a sheet: the export never carried one.
 */

import { usageAppSheets, requestedReports, writeOptionalReport } from "./usageAppSheets.js";
import { effectiveVisibility, sealedCovers } from "../../privacy/engine.js";
import { parsedRules } from "../../workspaceStore/parsedRules.js";
import { createControlPlane } from "../../controlPlane.js";
import { usagePersonId, usagePersonKeyOf } from "../../usage/person.js";
import { frontMatterFields } from "./about.js";
import { mergeSynced } from "./keep.js";
import { routeBugReports } from "./bugRouting.js";
import { alertWhenStuck } from "./usageAlert.js";
import { bugRoutingOn } from "../../workspaceStore/bugRoutes.js";
import { redMainIndex } from "../../workspaceStore/redMainIndex.js";
import { sourceFolderOf } from "./run.js";
import { writeSignupTotal } from "./signupTotal.js";
import { ownerReader } from "./runApp.js";
import { COHORT_SHEET, cohortRows } from "./usageCohorts.js";
import { GUEST_CHAT_SHEET, GUEST_STRETCH_SHEET, STRETCH_CUT, cutSaid, dueStretch, guestChatRows, guestStretchRows } from "./usageGuestChats.js";
import { writeActiveCounts } from "./usageCounts.js";
import { TOOL_SHEETS, toolCallRows, toolDayRows, toolsSinceOf } from "./usageToolCalls.js";
import { failed, noteAndDataFolder, noteText, openStoreFor, readSheet, sheetRowAt, stopped, writeOver } from "./runParts.js";

const LATER = "it will try again within the hour";
const DAY_MS = 86_400_000;
/** A run reads back this far once its sheets have rows, and this far the first time (the export keeps 30 days of texts). */
const SINCE_MS = 2 * DAY_MS;
const FIRST_SINCE_MS = 30 * DAY_MS;

/**
 * Where a run whose sheets have rows reads back from: two days, or further when the sync missed some, so rows a run
 * never wrote come back (2026-12-04 to 12-08 a held-back sheet stopped every run, and a later run reading two days
 * left the rest lost). Further means the earliest of: the last good sync (`syncedAt`), activity.csv's newest day
 * (`activityDays`, its `day` values), and the day before the latest run of days it has no rows for between days it
 * has, which still finds a gap once a good run has written past it. Never more than 30 days (what the export
 * keeps); `cut` splits a long read.
 */
export function usageReadsSince({ now, syncedAt = null, activityDays = [] }) {
  const floor = now - FIRST_SINCE_MS;
  let since = now - SINCE_MS;
  if (Number.isFinite(syncedAt)) since = Math.min(since, syncedAt - 60 * 60 * 1000);
  const days = new Set(activityDays.map((day) => String(day ?? "").slice(0, 10)).filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day)));
  if (days.size > 0) {
    const dayOf = (at) => new Date(at).toISOString().slice(0, 10);
    const sorted = [...days].sort();
    // From its newest day: a run that wrote nothing since then left the days after it.
    since = Math.min(since, Date.parse(`${sorted.at(-1)}T00:00:00Z`));
    const first = Math.max(Date.parse(`${sorted[0]}T00:00:00Z`), Date.parse(`${dayOf(floor)}T00:00:00Z`));
    // The latest day with no rows, from the first the plain read reaches backwards, then back to the first day of its run.
    // Only a gap with rows on both sides counts: a sheet that simply starts later has none.
    let missing = null;
    for (let at = Date.parse(`${dayOf(now - SINCE_MS)}T00:00:00Z`); at >= first; at -= DAY_MS) {
      if (!days.has(dayOf(at))) missing = at;
      else if (missing !== null) {
        // From the day before it too: the last run before the gap may have written only part of that day.
        since = Math.min(since, missing - DAY_MS);
        break;
      }
    }
  }
  return Math.max(since, floor);
}
/** What "returning" looks back over: active today and active on another day in the 7 before. */
const RETURNING_DAYS = 7;
/** The capability catalog's entries, as `CAPABILITIES` in `apps/convex/functions/lib/texOnboarding.ts` says them (a test holds the two equal). */
export const ONBOARDING_CAPABILITIES = Object.freeze(["habit", "calendar", "email", "checkins", "connectors", "logins", "knows_context"]);

/**
 * The sheets: their file, key, date column, columns and how long each keeps its rows. An `optional` sheet was
 * added after the source was armed, so a deployment whose owners have not made it yet still runs the others: a missing
 * one is skipped (its path is still checked owners only), and the run says so.
 */
export const USAGE_SHEETS = Object.freeze({
  activity: {
    file: "activity.csv",
    key: "id",
    date: "day",
    // 400 days, not 90: tex.lc's count of people who texted Tex reads every row (2026-12-21).
    keepDays: 400,
    columns: [
      { name: "id", type: "text" },
      { name: "day", type: "date" },
      { name: "person", type: "text" },
      { name: "texted", type: "number" },
      { name: "wrote", type: "number" },
      { name: "called", type: "number" },
      { name: "active", type: "number" },
      { name: "returning", type: "number" },
      // 1 for a staff, test or synthetic account (`apps/convex/functions/lib/staffAccounts.ts`; Sayo through Billy,
      // 2026-12-08, SUPA-188), worked out again every run for every row, so Active humans (non-staff) leaves them out.
      { name: "staff", type: "number" },
    ],
    added: ["staff"],
  },
  signups: {
    file: "sign-ups.csv",
    key: "person",
    date: "day",
    keepDays: 400,
    columns: [
      { name: "person", type: "text" },
      { name: "day", type: "date" },
      { name: "channel", type: "text" },
      { name: "day1_active", type: "number" },
      // The first touch's `ref` token (Billy, 2026-12-01), added after the sheet was made: an older sheet gains it,
      // empty for every account before it, and nothing is guessed for them.
      { name: "ref", type: "text" },
      // SUPA-349: whether they connected an AI app (never Tex or Context's own clients) within 24 hours of signing up,
      // empty until those 24 hours are over; the minutes it took, for those who did; and `staff` as in activity.csv.
      // Rows older than the export's month keep them empty, so a count asks for `ai_day1 >= 0`; of those, only somebody
      // on today's staff list is marked `staff`.
      { name: "ai_day1", type: "number" },
      { name: "ai_minutes", type: "number" },
      { name: "staff", type: "number" },
      // Which site the account signed up or signed in from (`tex` or `context`), and the first web
      // touch beside the channel (referrer origin, utm source and medium, landing path), SUPA-523.
      { name: "site", type: "text" },
      { name: "referrer", type: "text" },
      { name: "utm_source", type: "text" },
      { name: "utm_medium", type: "text" },
      { name: "path", type: "text" },
    ],
    added: ["ref", "ai_day1", "ai_minutes", "staff", "site", "referrer", "utm_source", "utm_medium", "path"],
  },
  replies: {
    file: "tex-replies.csv",
    key: "id",
    date: "at",
    keepDays: 30,
    columns: [
      { name: "id", type: "text" },
      { name: "at", type: "date" },
      { name: "kind", type: "text" },
      { name: "seconds", type: "number" },
      { name: "answered", type: "number" },
    ],
  },
  calls: {
    file: "calls.csv",
    key: "id",
    date: "at",
    // 8 days: its metrics read the last 7 (Request errors), and a day more covers a reading taken between runs. At 14
    // it passed the 50,000-row cap a sheet may hold on 2026-12-04, and every sheet after it stopped with it (Tex
    // Worker, 2026-12-08). The cap holds a sheet back whole rather than cut short, so its window is what keeps it under.
    keepDays: 8,
    columns: [
      { name: "id", type: "text" },
      { name: "at", type: "date" },
      { name: "tool", type: "text" },
      { name: "ms", type: "number" },
      { name: "ok", type: "number" },
      { name: "client", type: "text" },
      { name: "weight", type: "number" },
    ],
  },
  // One row per outbound connector call, from its own unsampled dataset (`connector_calls`): the `send` catalog the
  // gateway names (`apps/mcp/src/mcp/connectorCalls.js`), from an AI client (surface mcp) or Tex (surface tex). `ok` here is the call doing its job: a refusal, a JSON-RPC error
  // or a 5xx is 0 and its cause says which; a call held for the person's yes is 1 with cause `held`. calls.csv's `ok`
  // keeps its meaning (answered without a server failure), which Request errors depends on. 14 days: a few hundred rows
  // a day at most.
  connectors: {
    file: "connector-calls.csv",
    key: "id",
    date: "at",
    keepDays: 14,
    optional: true,
    rows: "connector calls",
    columns: [
      { name: "id", type: "text" },
      { name: "at", type: "date" },
      { name: "tool", type: "text" },
      { name: "action", type: "text" },
      { name: "ok", type: "number" },
      { name: "cause", type: "text" },
      { name: "client", type: "text" },
      { name: "surface", type: "text" },
      { name: "weight", type: "number" },
    ],
  },
  ...usageAppSheets,
  // Tex onboarding (`apps/convex/functions/texOnboarding.ts`, `docs/decisions/data-and-metrics/onboarding-funnel.md`):
  // one row per setup step outcome, connect moment (started, returned, finished, failed) and change in a fact Tex
  // reports. Codes and numbers only. 400 days, as sign-ups keep.
  onboarding: {
    file: "onboarding.csv",
    key: "id",
    date: "at",
    keepDays: 400,
    optional: true,
    rows: "onboarding events",
    columns: [
      { name: "id", type: "text" },
      { name: "at", type: "date" },
      { name: "person", type: "text" },
      { name: "kind", type: "text" },
      { name: "name", type: "text" },
      { name: "outcome", type: "text" },
      { name: "cause", type: "text" },
      { name: "value", type: "number" },
    ],
  },
  // One row per person who signed up: their life rung (a-d) now, a day and a week after sign-up (empty until that
  // day has passed), 1 or 0 for each capability catalog entry they have (B2a), and the day they last texted Tex 1:1
  // (empty if never), so a metric note can count who has left (A6) at its own threshold. Rewritten every run from facts.
  rungs: {
    file: "rungs.csv",
    key: "person",
    date: "day",
    keepDays: 400,
    optional: true,
    rows: "rungs",
    columns: [
      { name: "person", type: "text" },
      { name: "day", type: "date" },
      { name: "rung", type: "text" },
      { name: "day1", type: "text" },
      { name: "day7", type: "text" },
      ...ONBOARDING_CAPABILITIES.map((name) => ({ name, type: "number" })),
      { name: "last_text", type: "date" },
    ],
    added: ["last_text"],
  },
  bugs: {
    file: "bug-reports.csv",
    key: "reference",
    date: "filed",
    keepDays: 400,
    // The team's own columns: a new row says open and has no answer yet, and a run never writes over what they set.
    // `answered` (when the person first heard back) was added after the sheet was made (Muse, 2026-12-01: User
    // Feedback's 2-day replies reads `answered - filed`); an older sheet gains it empty.
    hand: ["status", "answered"],
    added: ["answered"],
    // `answered` fills itself when a reply reached the person (`feedback.markFeedbackAnswered`), only while the
    // cell is empty: a date the team typed stays.
    fill: ["answered"],
    columns: [
      { name: "reference", type: "text" },
      { name: "filed", type: "date" },
      { name: "person", type: "text" },
      { name: "channel", type: "text" },
      { name: "status", type: "text" },
      { name: "answered", type: "date" },
    ],
  },
  // Tex's tool calls and their daily snapshot, the Tool failures area's live reading (`usageToolCalls.js`).
  ...TOOL_SHEETS,
  // Each week's sign-ups and how many came back, counts only, from the two sheets above (`usageCohorts.js`).
  cohorts: COHORT_SHEET,
  // Each week's group-chat guests, and how many started their own chat over three weeks, counted in the control plane (`usageGuestChats.js`).
  guestChats: GUEST_CHAT_SHEET,
  guestStretch: GUEST_STRETCH_SHEET,
});

/**
 * The channels a sign-up can name, as `SIGNUP_CHANNELS` in `packages/shared/src/signupChannel.ts` says them (a test
 * holds the two lists equal). Anything else an export carries is not written.
 */
export const SIGNUP_CHANNELS = new Set(["ai", "search", "social", "invite", "invitation", "referral", "guest_pass", "direct", "other", "tex", "agent"]);
/** The sites a sign-up can name, as `SIGNUP_SITES` in `packages/shared/src/signupChannel.ts` says them. */
export const SIGNUP_SITES = new Set(["context", "tex"]);
/**
 * The landing paths a stored touch can name, as `LANDING_SEGMENTS` in `packages/shared/src/signupChannel.ts` says
 * them plus `/` and `/other` (a test holds the two lists equal). Anything else an export carries is not written.
 */
export const LANDING_PATHS = new Set([
  "/", "/other", "/a", "/b", "/c", "/tex", "/text", "/texts", "/invite", "/s", "/note", "/authorize", "/connect",
  "/signin", "/waitlist", "/download", "/privacy", "/terms", "/support", "/preview", "/data", "/guides", "/compare", "/writing",
]);

/**
 * A stored first-touch field, re-validated on export: short plain text, no control characters; a referrer must
 * be an http(s) origin, `source` and `medium` must be a label token (`REF_TOKEN`), and `path` must be one of
 * `LANDING_PATHS`. Anything else is blank and never clears a held cell.
 */
function touchField(raw, { origin = false, label = false, path = false } = {}) {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 100 || /[\u0000-\u001f\u007f]/.test(raw)) return "";
  if (origin) {
    try {
      const url = new URL(raw);
      if ((url.protocol !== "https:" && url.protocol !== "http:") || url.origin !== raw) return "";
    } catch {
      return "";
    }
  }
  if (label && !REF_TOKEN.test(raw)) return "";
  if (path && !LANDING_PATHS.has(raw)) return "";
  return raw;
}
/** The ways a bug report comes in, as the control plane's receipts say them. */
const BUG_CHANNELS = new Set(["app", "tex", "tex-group", "agent"]);
/** The app's platforms and vital kinds (`apps/convex/functions/appVitals.ts`). */
const APP_PLATFORMS = new Set(["web", "desktop", "ios", "android"]);
const APP_KINDS = new Set(["start", "load", "session", "error"]);
/**
 * A sign-up's `ref` token, as `REF_TOKEN` in `packages/shared/src/signupChannel.ts` says it (a test holds the two
 * equal): a short lower-case token, never a URL or another query key. Anything else an export carries is not written.
 */
export const REF_TOKEN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
/** An onboarding event's kind, and the shape of its name, outcome and cause codes (`apps/convex/functions/lib/texOnboarding.ts`). */
const ONBOARDING_KINDS = new Set(["step", "connect", "fact"]);
const ONBOARDING_CODE = /^[a-z][a-z0-9_]{0,39}$/;
const LIFE_RUNGS = new Set(["a", "b", "c", "d"]);
/** A report's reference: the 32-hex event id the person was told. */
const REFERENCE = /^[0-9a-f]{32}$/;

/** A connector call's tool and action, as the gateway names them (`send`, `email`). */
const CONNECTOR_CODE = /^[a-z][a-z0-9_]{0,31}$/;
/** The fixed cause codes a connector call can carry (`apps/mcp/src/mcp/connectorCalls.js`), and "other" for anything else. */
const CONNECTOR_CAUSES = new Set(["", "held", "refused", "thrown", "5xx"]);
const CONNECTOR_SURFACES = new Set(["mcp", "tex"]);
/** A client's product name as the gateway writes it (`CLIENT` in `lib/usagePeopleTimings.ts`). */
const CLIENT_NAME = /^[A-Za-z0-9 ._-]{0,40}$/;

/** This deployment's usage workspace slug, lower-case without `@`, or null when it names none. */
export function usageWorkspaceOf(env) {
  const raw = typeof env?.USAGE_WORKSPACE === "string" ? env.USAGE_WORKSPACE.trim().replace(/^@/, "").toLowerCase() : "";
  return /^[a-z0-9][a-z0-9-]{0,63}$/.test(raw) ? raw : null;
}

/** Whether the about.md says this is the usage source. */
export function isUsageAbout(text) {
  return String(frontMatterFields(text).source ?? "").trim().toLowerCase() === "usage";
}

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const instant = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const flag = (value) => (value === true || value === "1" || value === 1 ? "1" : "0");

/** Whether every path is owners only by both renderings: `private`, and under no sealed folder. Or `{unknown}`. */
export async function ownersOnly(client, paths) {
  const audiences = await Promise.all(["member", "guest"].map((audience) => client.rules.get(audience)));
  const held = audiences.map((answer) => answer?.rules ?? null);
  if (held.some((rules) => rules === null)) return { unknown: true };
  for (const rules of held) {
    const parsed = parsedRules(rules);
    const open = paths.find((path) => sealedCovers(path, parsed.rules) || effectiveVisibility(path, parsed.rules, parsed.overrides) !== "private");
    if (open !== undefined) return { open };
  }
  return { ok: true };
}

/**
 * The export, MAC'd and shaped into each sheet's rows, merged with what `held` (each sheet's parsed rows by key)
 * already says: a flag once set stays set, and a sign-up's day-1 mark is never taken back when its days age out.
 * Pure but for the MAC.
 */
/** The person ids of the export's test users (or its staff, `staffPeople`); none when it names none. */
/** How many people texted Tex in these activity rows: one each, however many days, staff (by MAC) left out. */
export function textedTex(rows, staff = new Set()) {
  const people = new Set();
  for (const row of Array.isArray(rows) ? rows : []) {
    const person = String(row?.person ?? "");
    if (person !== "" && String(row?.texted ?? "") === "1" && !staff.has(person)) people.add(person);
  }
  return people.size;
}

export async function testPersonIds(key, testPeople) {
  const ids = new Set();
  for (const userId of Array.isArray(testPeople) ? testPeople : []) {
    if (typeof userId !== "string" || userId === "") continue;
    const person = await usagePersonId(key, userId);
    if (typeof person === "string" && person !== "") ids.add(person);
  }
  return ids;
}

/**
 * A sign-up's `ai_day1` and `ai_minutes`, both empty until its first 24 hours are over, connected or not: a share that
 * counted the early connections but not the people still to connect would read high. After that a connection once
 * written stays, whatever happens to its grant since; with no entry (an older control plane, or an account past the
 * export's month) what the sheet holds stays.
 */
function firstDayCells(entry, old, now) {
  const kept = { ai_day1: String(old?.ai_day1 ?? ""), ai_minutes: String(old?.ai_minutes ?? "") };
  if (entry === undefined) return kept;
  if (now - entry.at <= DAY_MS) return { ai_day1: "", ai_minutes: "" };
  if (kept.ai_day1 === "1") return kept;
  const took = Number.isFinite(entry.aiAt) ? entry.aiAt - entry.at : null;
  if (took !== null && took <= DAY_MS) return { ai_day1: "1", ai_minutes: String(Math.max(0, Math.round(took / 60_000))) };
  return { ai_day1: "0", ai_minutes: "" };
}

export async function usageRows(exported, { key, held, now, staff = new Set() }) {
  const macs = new Map();
  const mac = async (userId) => {
    if (!macs.has(userId)) macs.set(userId, await usagePersonId(key, userId));
    return macs.get(userId);
  };

  // Activity: one row per person-day, flags OR'ed over what the sheet holds and what the export says.
  const days = new Map();
  for (const row of held.activity.values()) {
    if (typeof row.person !== "string" || row.person === "" || typeof row.day !== "string") continue;
    days.set(`${row.day}:${row.person}`, { id: `${row.day}:${row.person}`, day: row.day, person: row.person, texted: flag(row.texted), wrote: flag(row.wrote), called: flag(row.called) });
  }
  const touch = (day, person) => {
    const id = `${day}:${person}`;
    if (!days.has(id)) days.set(id, { id, day, person, texted: "0", wrote: "0", called: "0" });
    return days.get(id);
  };
  for (const row of exported.activity ?? []) {
    if (typeof row?.person !== "string" || !/^[0-9a-f]{16}$/.test(row.person) || typeof row.day !== "string") continue;
    const entry = touch(row.day, row.person);
    if (row.wrote === true) entry.wrote = "1";
    if (row.called === true) entry.called = "1";
  }
  const replies = [];
  for (const text of exported.texts ?? []) {
    const person = await mac(text?.userId);
    if (person === null || !Number.isFinite(text.at)) continue;
    touch(dayOf(text.at), person).texted = "1";
    // An answered text is in the replies' timings already; one that wasn't answered is only here.
    if (text.outcome !== "answered") replies.push({ id: `unanswered:${text.at}:${person}`, at: instant(text.at), kind: "one", seconds: "", answered: "0" });
  }
  // A text in a group chat is texting Tex too (Dev2, 2026-12-31). Not a reply to time: `replies` stays 1:1.
  for (const text of exported.groupTexts ?? []) {
    const person = await mac(text?.userId);
    if (person !== null && Number.isFinite(text.at)) touch(dayOf(text.at), person).texted = "1";
  }
  // Returning counts the same people Returning users divides by: active (texted or wrote) that day and on another day
  // in the 7 before. A day with only an AI client's call is neither, or the share passes 100% (it read 150% on
  // 2026-11-25: one person whose client called today, and who texted last week, was counted over two active).
  const activeDays = new Map();
  for (const entry of days.values()) {
    entry.active = entry.texted === "1" || entry.wrote === "1" ? "1" : "0";
    if (entry.active !== "1") continue;
    const list = activeDays.get(entry.person) ?? [];
    list.push(Date.parse(`${entry.day}T00:00:00Z`));
    activeDays.set(entry.person, list);
  }
  for (const entry of days.values()) {
    const at = Date.parse(`${entry.day}T00:00:00Z`);
    const before = entry.active === "1" ? activeDays.get(entry.person) : [];
    entry.returning = before.some((other) => other < at && other >= at - RETURNING_DAYS * DAY_MS) ? "1" : "0";
    entry.staff = staff.has(entry.person) ? "1" : "0";
  }

  // Sign-ups: one row per person, active on their sign-up day or the day after.
  const signups = [];
  // The last month's accounts and their first AI connection. An account this run doesn't export as a sign-up is written
  // again only when the sheet holds it: its first day may have ended, or it connected, since its row was written.
  const firstDays = new Map();
  for (const entry of exported.firstDay ?? []) {
    const person = await mac(entry?.userId);
    if (person !== null && Number.isFinite(entry.at)) firstDays.set(person, entry);
  }
  const exportedPeople = new Set();
  for (const made of exported.signups ?? []) exportedPeople.add(await mac(made?.userId));
  const again = [...firstDays].filter(([person]) => !exportedPeople.has(person) && held.signups.has(person)).map(([, entry]) => ({ at: entry.at, userId: entry.userId }));
  for (const made of [...(exported.signups ?? []), ...again]) {
    const person = await mac(made?.userId);
    if (person === null || !Number.isFinite(made.at)) continue;
    const day = dayOf(made.at);
    const next = dayOf(made.at + DAY_MS);
    const activeThen = [day, next].some((d) => days.has(`${d}:${person}`));
    const old = held.signups.get(person);
    // The channel the account recorded when it was made (`apps/convex/functions/signupChannels.ts`) wins; with none,
    // what the sheet holds stays, so an empty export never clears a hand correction and an old `unknown` stays one.
    const real = typeof made.channel === "string" && SIGNUP_CHANNELS.has(made.channel) ? made.channel : "";
    const channel = real !== "" ? real : typeof old?.channel === "string" ? old.channel : "";
    // The ref token the same way: the export's when it is a token, else what the sheet holds, never cleared.
    const ref = typeof made.ref === "string" && REF_TOKEN.test(made.ref) ? made.ref : typeof old?.ref === "string" && REF_TOKEN.test(old.ref) ? old.ref : "";
    // The sign-up site and the first web touch beside the channel: the export's when valid, else what the sheet holds.
    const site = typeof made.site === "string" && SIGNUP_SITES.has(made.site) ? made.site : typeof old?.site === "string" && SIGNUP_SITES.has(old.site) ? old.site : "";
    const touch = made.touch !== null && typeof made.touch === "object" && !Array.isArray(made.touch) ? made.touch : {};
    const referrer = touchField(touch.referrer, { origin: true }) || touchField(old?.referrer, { origin: true });
    const utmSource = touchField(touch.source, { label: true }) || touchField(old?.utm_source, { label: true });
    const utmMedium = touchField(touch.medium, { label: true }) || touchField(old?.utm_medium, { label: true });
    const path = touchField(touch.path, { path: true }) || touchField(old?.path, { path: true });
    signups.push({ person, day, channel, day1_active: activeThen || flag(old?.day1_active) === "1" ? "1" : "0", ref, site, referrer, utm_source: utmSource, utm_medium: utmMedium, path, ...firstDayCells(firstDays.get(person), old, now), staff: staff.has(person) ? "1" : "0" });
  }
  // Every other sign-up the sheet holds keeps its row. Only somebody on today's staff list is marked: an account that is
  // gone is on no list, so a mark already there stays and a blank one stays blank, never a guessed 0 (SUPA-347).
  const written = new Set(signups.map((row) => row.person));
  for (const [person, old] of held.signups) if (!written.has(person)) signups.push({ ...old, staff: staff.has(person) ? "1" : String(old.staff ?? "") });

  for (const reply of exported.replies ?? []) {
    if (!Number.isFinite(reply?.at) || !Number.isFinite(reply.seconds) || (reply.kind !== "one" && reply.kind !== "group")) continue;
    replies.push({ id: `${reply.at}:${reply.kind}:${reply.seconds}`, at: instant(reply.at), kind: reply.kind, seconds: String(reply.seconds), answered: "1" });
  }

  const calls = [];
  for (const call of exported.calls ?? []) {
    if (!Number.isFinite(call?.at) || typeof call.tool !== "string" || !Number.isFinite(call.ms)) continue;
    calls.push({ id: `${call.at}:${call.tool}:${call.ms}`, at: instant(call.at), tool: call.tool, ms: String(call.ms), ok: call.ok === true ? "1" : "0", client: typeof call.client === "string" ? call.client : "", weight: String(Number.isFinite(call.weight) ? call.weight : 1) });
  }

  // App vitals: the platform, the kind, the milliseconds (a timing only) and the random session id, nothing else.
  const app = [];
  for (const vital of exported.vitals ?? []) {
    if (!Number.isFinite(vital?.at) || !APP_PLATFORMS.has(vital.platform) || !APP_KINDS.has(vital.kind) || typeof vital.session !== "string" || !/^[0-9a-f]{16}$/.test(vital.session)) continue;
    const timed = vital.kind === "start" || vital.kind === "load";
    if (timed && !(Number.isFinite(vital.ms) && vital.ms >= 0)) continue;
    app.push({ id: `${vital.session}:${vital.kind}`, at: instant(vital.at), platform: vital.platform, kind: vital.kind, ms: timed ? String(Math.round(vital.ms)) : "", session: vital.session });
  }

  // Bug reports: one row per report, by the reference the person was told, so the report itself is found by it
  // (a Tex bug note's `reference:`, the app's Sentry event). Never a word of the report.
  const bugs = [];
  for (const bug of exported.bugs ?? []) {
    if (!Number.isFinite(bug?.at) || typeof bug.reference !== "string" || !REFERENCE.test(bug.reference) || !BUG_CHANNELS.has(bug.channel)) continue;
    const person = await mac(bug.userId);
    if (person === null) continue;
    const answered = Number.isFinite(bug.answeredAt) && bug.answeredAt >= bug.at ? instant(bug.answeredAt) : "";
    bugs.push({ reference: bug.reference, filed: instant(bug.at), person, channel: bug.channel, status: "open", answered });
  }

  // Connector calls: one row per call, by its surface, tool, action and time. The cause is one of the fixed codes
  // or "other"; the client only if it is a product name. Nothing else the export carries reaches the sheet.
  const connectors = [];
  for (const call of exported.connectors ?? []) {
    if (!Number.isFinite(call?.at) || !Number.isFinite(call.ms) || call.ms < 0) continue;
    if (typeof call.tool !== "string" || !CONNECTOR_CODE.test(call.tool) || typeof call.action !== "string" || !CONNECTOR_CODE.test(call.action)) continue;
    if (!CONNECTOR_SURFACES.has(call.surface)) continue;
    const cause = CONNECTOR_CAUSES.has(call.cause) ? call.cause : "other";
    const client = typeof call.client === "string" && CLIENT_NAME.test(call.client) ? call.client : "";
    connectors.push({
      id: `${call.at}:${call.surface}:${call.tool}:${call.action}:${call.ms}`,
      at: instant(call.at),
      tool: call.tool,
      action: call.action,
      ok: call.ok === true ? "1" : "0",
      cause,
      client,
      surface: call.surface,
      weight: String(Number.isFinite(call.weight) ? call.weight : 1),
    });
  }

  // Tex onboarding: one row per event by its person, kind, name and time, and one row per person's rung. Codes only;
  // anything that is not one is not written.
  const onboarding = [];
  for (const event of exported.onboarding?.events ?? []) {
    if (!Number.isFinite(event?.at) || !ONBOARDING_KINDS.has(event.kind) || typeof event.name !== "string" || !ONBOARDING_CODE.test(event.name)) continue;
    const outcome = typeof event.outcome === "string" && ONBOARDING_CODE.test(event.outcome) ? event.outcome : "";
    if (event.kind !== "fact" && outcome === "") continue;
    const value = event.kind === "fact" && Number.isInteger(event.value) && event.value >= 0 ? String(event.value) : "";
    if (event.kind === "fact" && value === "") continue;
    const person = await mac(event.userId);
    if (person === null) continue;
    const cause = event.kind === "connect" && outcome === "failed" && typeof event.cause === "string" && ONBOARDING_CODE.test(event.cause) ? event.cause : "";
    onboarding.push({ id: `${event.at}:${person}:${event.kind}:${event.name}:${outcome || value}`, at: instant(event.at), person, kind: event.kind, name: event.name, outcome, cause, value });
  }
  const rungs = [];
  for (const row of exported.onboarding?.rungs ?? []) {
    if (!Number.isFinite(row?.joined) || !LIFE_RUNGS.has(row.now)) continue;
    const person = await mac(row.userId);
    if (person === null) continue;
    const has = new Set(Array.isArray(row.has) ? row.has : []);
    const checkpoint = (value) => (LIFE_RUNGS.has(value) ? value : "");
    rungs.push({ person, day: dayOf(row.joined), rung: row.now, day1: checkpoint(row.day1), day7: checkpoint(row.day7), ...Object.fromEntries(ONBOARDING_CAPABILITIES.map((name) => [name, has.has(name) ? "1" : "0"])), last_text: Number.isFinite(row.lastText) ? dayOf(row.lastText) : "" });
  }

  return { activity: [...days.values()], signups, replies, calls, app, bugs, connectors, onboarding, rungs };
}

/**
 * Run the source. `deps` as `runUrlSource`'s: `{env, client, workspaceId, source: {noteId, armedBy}, now?,
 * openStore?, controlPlane?, usageExport?, personKey?}`; the control plane's `usageExport(since)` is the read, and
 * `usageExport` and `personKey` stand in for it and the MAC key in the suite.
 */
export async function runUsageSource(deps) {
  return await alertWhenStuck(deps, await runUsageOnce(deps));
}

async function runUsageOnce(deps) {
  const { client, workspaceId, source, env } = deps;
  const now = typeof deps.now === "function" ? deps.now() : Date.now();

  // 1. This deployment still names a usage workspace.
  if (usageWorkspaceOf(env) === null) return stopped("Stopped: this deployment no longer names a workspace for Context usage.");

  // 2. Whose standing: a live owner.
  const owner = await ownerReader(client, source.armedBy);
  if (owner.result) return owner.result;
  const { reader } = owner;

  // 3. That the source still is one.
  const found = await noteAndDataFolder(client, reader, source.noteId, "its about.md");
  if (found.result) return found.result;
  const folder = sourceFolderOf(found.path, found.dataFolder);
  if (folder === null) return stopped("Stopped: its about.md is no longer in a source folder of the Data folder.");
  const about = await noteText(client, reader, found.path, "its about.md");
  if (about.result) return about.result;
  if (!isUsageAbout(about.text)) return stopped("Stopped: its about.md no longer says source: usage.");

  const names = Object.keys(USAGE_SHEETS);
  const reports = ["performance", "dailyWrites"];
  const pathOf = Object.fromEntries(names.map((name) => [name, `${folder}/${USAGE_SHEETS[name].file}`]));
  const rowOf = {};
  const absent = new Set();
  for (const name of names) {
    const row = await sheetRowAt(client, reader, pathOf[name], `Make it with the columns ${USAGE_SHEETS[name].columns.map((c) => c.name).join(", ")}, owners only.`);
    if (row.missing && USAGE_SHEETS[name].optional === true) {
      absent.add(name);
      continue;
    }
    if (row.result && !reports.includes(name)) return row.result;
    rowOf[name] = row.row;
  }
  const { requested, issues } = await requestedReports({ client, ownersOnly, reports, pathOf, rowOf, absent });
  const present = names.filter((name) => !reports.includes(name) && !absent.has(name));

  // 4. Owners only, every core sheet (a missing optional one too: its path is checked before anything is read), every run.
  let only;
  try {
    only = await ownersOnly(client, names.filter((name) => !reports.includes(name)).map((name) => pathOf[name]));
  } catch {
    return failed(`Context couldn't check who can see these sheets just now; ${LATER}.`);
  }
  if (only.unknown) return failed(`Context couldn't check who can see these sheets just now; ${LATER}.`);
  if (only.open) return stopped(`Stopped: ${only.open} can be opened by more than this workspace's owners. Make ${folder} owners only, then press Sync now.`);

  const key = deps.personKey !== undefined ? deps.personKey : await usagePersonKeyOf(env);
  if (!key) return failed("Nothing was written: this deployment has no key for person ids.");

  const opened = await openStoreFor(deps, workspaceId, source.armedBy);
  if (opened.result) return opened.result;
  const { store } = opened;
  // This workspace and owner, both just checked, are where the red-main mail goes (`redMain/door.js`). Never fails a run.
  if (env?.CONTEXT_RED_MAIN_MAIL === "on") await redMainIndex(env)?.arm({ workspaceId, userId: source.armedBy }).catch(() => console.log(JSON.stringify({ event: "red_main_arm_failed" })));
  const read = {};
  for (const name of present) {
    const sheet = await readSheet(store, rowOf[name].key, pathOf[name]);
    if (sheet.result) return sheet.result;
    read[name] = sheet;
  }
  const keyed = (name) => new Map(read[name].sheet.rows.map((row) => [String(row?.[USAGE_SHEETS[name].key] ?? ""), row]).filter(([id]) => id !== ""));
  const first = read.activity.sheet.rows.length === 0;
  const firstBugs = read.bugs.sheet.rows.length === 0;

  const heldRows = (name) => (present.includes(name) ? read[name].sheet.rows : null);
  const stretch = dueStretch({ now, weekly: heldRows("guestChats"), written: heldRows("guestStretch") });
  let exported;
  try {
    const reach = usageReadsSince({ now, syncedAt: source.synced?.at ?? null, activityDays: read.activity.sheet.rows.map((row) => row?.day) });
    const since = first ? now - FIRST_SINCE_MS : reach;
    const bugsSince = firstBugs ? now - FIRST_SINCE_MS : reach;
    // Tex's tool calls are asked for only once their sheet is there, from its newest row.
    const toolsSince = present.includes("toolCalls") ? toolsSinceOf(read.toolCalls.sheet.rows, now) : undefined;
    const asked = [since, bugsSince, toolsSince, present.includes("guestChats"), stretch ?? undefined, requested.has("performance") || undefined, requested.has("dailyWrites") || undefined];
    exported = typeof deps.usageExport === "function" ? await deps.usageExport(...asked) : await createControlPlane(env).usageExport(...asked);
  } catch {
    return failed(`Context couldn't read usage just now; ${LATER}.`);
  }
  if (!exported || typeof exported !== "object") return failed(`Context couldn't read usage just now; ${LATER}.`);

  // Test users (Dev, 2026-12-07: "get them out of my dashboards"): every row of theirs is dropped, the sheets' and this
  // run's alike, by their person id or an id that ends in it (`apps/convex/functions/lib/testAccounts.ts`).
  const testPeople = await testPersonIds(key, exported.testPeople);
  const notTest = (row) => !testPeople.has(String(row?.person ?? "")) && !testPeople.has(String(row?.id ?? "").split(":").at(-1));
  if (testPeople.size > 0) {
    for (const name of present) read[name] = { ...read[name], sheet: { ...read[name].sheet, rows: read[name].sheet.rows.filter(notTest) } };
  }
  // Staff (SUPA-188): kept, but every activity row of theirs is marked, so a count can leave them out.
  const staff = await testPersonIds(key, exported.staffPeople);
  const rows = await usageRows(exported, { key, held: { activity: keyed("activity"), signups: keyed("signups") }, now, staff });
  rows.guestChats = guestChatRows(exported.guestChats);
  rows.guestStretch = guestStretchRows(exported.guestStretch, stretch);
  rows.toolCalls = toolCallRows(exported.toolCalls);
  rows.toolDays = present.includes("toolCalls") ? toolDayRows(read.toolCalls.sheet.rows, rows.toolCalls, now) : [];
  if (testPeople.size > 0) for (const name of Object.keys(rows)) rows[name] = rows[name].filter(notTest);
  // After the test users are gone, from every row both sheets will hold.
  rows.cohorts = present.includes("cohorts") ? cohortRows({ signups: rows.signups, activity: rows.activity, now, channels: SIGNUP_CHANNELS }) : [];
  // tex.lc's counter (`signupTotal.js`): the people who have texted Tex, staff and test accounts left out, from the
  // activity sheet's rows and this run's (Dev, 2026-12-21: "people that have texted tex", "no staff no test").
  if (present.includes("activity")) writeSignupTotal(env, textedTex([...read.activity.sheet.rows, ...rows.activity], staff));
  let total = 0;
  // A sheet that would pass the cap is held back and named; the others are still written, so one sheet's size never
  // stops bug-reports.csv and the routing that reads it (2026-12-04 to 12-08: calls.csv held every sheet back).
  const refused = [];
  for (const name of present) {
    const spec = USAGE_SHEETS[name];
    const { text, current } = read[name];
    const sheet = spec.derived === true ? { ...read[name].sheet, rows: [] } : read[name].sheet;
    const merged = mergeSynced({ path: pathOf[name], sheet: sheet.columns.length > 0 ? sheet : null, columns: spec.columns, incoming: rows[name], key: spec.key, dateColumn: spec.date, now, keepDays: spec.keepDays, handColumns: spec.hand ?? [], addedColumns: spec.added ?? [], fillColumns: spec.fill ?? [], trimToCap: name === "calls" });
    if (!merged.ok) {
      refused.push(merged.refused);
      continue;
    }
    total += merged.rows;
    if (merged.text === text) continue;
    const wrote = await writeOver({ store, client, workspaceId, armedBy: source.armedBy, path: pathOf[name], key: rowOf[name].key, current, next: merged.text, now, details: { rows: merged.rows, added: merged.added, changed: merged.changed, from: "context usage" } });
    if (wrote !== null) return wrote.result;
  }
  // Totals alone, for readers who can't open these sheets (`usageCounts.js`); never from an activity sheet held back.
  if (!refused.some((why) => why.includes(pathOf.activity))) {
    const counted = await writeActiveCounts({ store, client, workspaceId, armedBy: source.armedBy, reader, dataFolder: found.dataFolder, activity: rows.activity, now });
    if (counted.result) return counted.result;
    if (counted.refused) refused.push(counted.refused);
  }
  // Bug reports routed to their holders' mailboxes, once the sheets are written (`bugRouting.js`); off unless the flag is on.
  if (bugRoutingOn(env) && present.includes("bugs")) {
    try {
      await routeBugReports({ env, client, store, workspaceId, armedBy: source.armedBy, reader, sheetPath: pathOf.bugs, sheetKey: rowOf.bugs.key, area: String(frontMatterFields(about.text).bug_area ?? "").trim() || null, now });
    } catch {
      // routeBugReports does not throw; this keeps the sync's own answer whatever it does.
    }
  }
  if (refused.length > 0) return failed(`The other sheets were written, but ${refused.join("; ")}.`);
  // A cut guest count alone is not a failed run: that would read every other sheet further back each hour and send the
  // stuck-sync notice. An older control plane sends no `listsCut`, and then any cut fails the run.
  const guestsOnly = exported.guestChatsCut === true && exported.listsCut === false;
  if (exported.cut === true && !guestsOnly) return failed(cutSaid(exported));
  // Sentences for what this run could not do, each once. A sheet not made yet makes the run partial: the others were written.
  const said = guestsOnly ? [cutSaid(exported)] : [];
  if (exported.guestStretchCut === true) said.push(STRETCH_CUT);
  said.push(...issues);
  for (const name of requested) {
    const result = await writeOptionalReport({ store, client, reader, workspaceId, armedBy: source.armedBy, now, ownersOnly,
      path: pathOf[name], key: rowOf[name]?.key, name, data: exported[name]?.rows });
    if (result.error) said.push(result.error);
    else total += result.rows;
  }
  for (const name of absent) if (!reports.includes(name)) said.push(`${USAGE_SHEETS[name].file} is missing, so ${USAGE_SHEETS[name].rows} weren't written. Make it with the columns ${USAGE_SHEETS[name].columns.map((c) => c.name).join(", ")}, owners only, or press Sync now.`);
  if (typeof exported.timingsError === "string" && exported.timingsError !== "") return failed(`Calls, connector calls and Tex replies weren't read: ${exported.timingsError}.`);
  if (said.length > 0) return { outcome: "partial", rows: total, path: folder, said: said.join(" ") };
  return { outcome: "ok", rows: total, path: folder };
}
