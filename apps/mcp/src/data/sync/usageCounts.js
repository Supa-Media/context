/**
 * Team-readable usage totals and aggregates in `data/usage-counts/`, so people and bots who can't open the owners-only
 * usage sheets can still read the company numbers. Worked out from the usage sheets' rows the run already holds (and
 * the guest-chat counts it asked the control plane for), so they ask the control plane for nothing new.
 *
 * Every sheet sits outside the usage folder, because everything in that folder is owners only. Each one is optional
 * and off until somebody makes it; removing it turns it off. The destination is checked team-only, by both the member
 * and guest renderings, before anything is written. Every row carries `read_at`, the time it was read. No person id,
 * raw row or sheet is copied here.
 *
 * Grouped counts never name fewer than 5 people, zero included: they read `<5`, and no grouped sheet has a total row
 * that could be subtracted from its rows. `daily.csv` follows the same rule for its sign-up columns: counts under 5
 * read `<5`, and a day whose sign-ups include someone from a group the published grouped sheets hide as `<5` is left
 * blank in both sign-up columns, because any number there could be subtracted from the grouped sheets to name the
 * hidden group (masking it `<5` would still bound it from above and could pin a hidden count when the day totals add
 * up). `active.csv` is the earlier totals-only sheet; `daily.csv`'s active columns are the same exact totals as
 * `active.csv`. A row whose values did not change keeps its `read_at`, so an unchanged run writes nothing.
 */

import { effectiveVisibility, sealedCovers } from "../../privacy/engine.js";
import { parsedRules } from "../../workspaceStore/parsedRules.js";
import { mergeSynced } from "./keep.js";
import { failed, readSheet, sheetRowAt, writeOver } from "./runParts.js";
import { COHORT_KEEP_DAYS, HIDDEN, MIN_COUNT, cohortRows, mondayOf } from "./usageCohorts.js";

const DAY_MS = 86_400_000;
const WINDOW_DAYS = 7;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const FOLDER = "usage-counts";
/** Every sign-up row without a valid `ref` token is in this group; parentheses keep it apart from a real token. */
export const NO_REF = "(none)";
/** The two campaign tags the Growth team asked for, always named with their read time even when under 5. */
export const NAMED_REFS = Object.freeze(["reddit", "reddit-community"]);

export const COUNT_SHEET = Object.freeze({
  folder: FOLDER,
  file: "active.csv",
  key: "day",
  date: "day",
  keepDays: 400,
  columns: Object.freeze([
    { name: "day", type: "date" },
    { name: "read_at", type: "date" },
    { name: "active", type: "number" },
    { name: "active_non_staff", type: "number" },
  ]),
});

/**
 * Sign-ups and active people per UTC day, last 30 days only. Sign-up counts read `<5` under 5 and are blank on days
 * that could be subtracted from the grouped sheets; active counts are the exact totals of `active.csv`.
 */
export const DAILY_SHEET = Object.freeze({
  folder: FOLDER,
  file: "daily.csv",
  key: "day",
  date: "day",
  keepDays: 30,
  columns: Object.freeze([
    { name: "day", type: "date" },
    { name: "read_at", type: "date" },
    { name: "sign_ups", type: "text" },
    { name: "sign_ups_non_staff", type: "text" },
    { name: "active", type: "number" },
    { name: "active_non_staff", type: "number" },
  ]),
});

/** Sign-ups by their first-touch `ref` token, over every sign-up row the sheet keeps. No total row. */
export const SIGNUP_REF_SHEET = Object.freeze({
  folder: FOLDER,
  file: "signup-refs.csv",
  key: "ref",
  date: "read_at",
  keepDays: 400,
  derived: true,
  columns: Object.freeze([
    { name: "ref", type: "text" },
    { name: "read_at", type: "date" },
    { name: "sign_ups", type: "text" },
    { name: "sign_ups_non_staff", type: "text" },
  ]),
});

/** Sign-ups by product and channel, over every sign-up row the sheet keeps. No total row. */
export const SIGNUP_SOURCE_SHEET = Object.freeze({
  folder: FOLDER,
  file: "signup-sources.csv",
  key: "id",
  date: "read_at",
  keepDays: 400,
  derived: true,
  columns: Object.freeze([
    { name: "id", type: "text" },
    { name: "product", type: "text" },
    { name: "channel", type: "text" },
    { name: "read_at", type: "date" },
    { name: "sign_ups", type: "text" },
    { name: "sign_ups_non_staff", type: "text" },
  ]),
});

/** Weekly sign-up cohorts, the team-readable copy of `cohorts.csv` with `read_at`; counts under 5 read `<5`. */
export const COHORT_COUNTS_SHEET = Object.freeze({
  folder: FOLDER,
  file: "cohorts.csv",
  key: "id",
  date: "week",
  keepDays: 400,
  derived: true,
  columns: Object.freeze([
    { name: "id", type: "text" },
    { name: "week", type: "date" },
    { name: "product", type: "text" },
    { name: "channel", type: "text" },
    { name: "read_at", type: "date" },
    { name: "signed_up", type: "text" },
    { name: "day1_active", type: "text" },
    { name: "week2_active", type: "text" },
    { name: "week2_percent", type: "number" },
    { name: "week4_active", type: "text" },
    { name: "week4_percent", type: "number" },
  ]),
});

/** People who came back (active on a day and on another day in the 7 before), per UTC day, staff apart. */
export const RETURNING_SHEET = Object.freeze({
  folder: FOLDER,
  file: "returning.csv",
  key: "day",
  date: "day",
  keepDays: 400,
  columns: Object.freeze([
    { name: "day", type: "date" },
    { name: "read_at", type: "date" },
    { name: "returning", type: "text" },
    { name: "returning_non_staff", type: "text" },
  ]),
});

/** Group-chat guests who started their own chat with Tex, over each three-week stretch; under 5 reads `<5`. */
export const GUEST_CONVERSION_SHEET = Object.freeze({
  folder: FOLDER,
  file: "guest-conversions.csv",
  key: "start",
  date: "start",
  keepDays: 400,
  columns: Object.freeze([
    { name: "start", type: "date" },
    { name: "read_at", type: "date" },
    { name: "own_chat", type: "text" },
  ]),
});

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const readAt = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const dayMs = (day) => Date.parse(`${day}T00:00:00Z`);
/** A count a team sheet may show: under 5 people (zero included) reads `<5`. */
const shown = (count) => (count < MIN_COUNT ? HIDDEN : String(count));
const shownValue = (value) => {
  const count = typeof value === "number" ? value : Number(String(value ?? "").trim());
  return Number.isInteger(count) && count >= MIN_COUNT ? String(count) : HIDDEN;
};

/**
 * A row for every UTC day the run holds activity for (or the sheet already has) within its kept range: people active
 * on that day or any of the 6 before, everyone and non-staff (a person with `staff` 1 on any of those days is staff).
 * Future days are left out, as are days past the kept range.
 */
export function activeCountRows(activity, now, heldRows = []) {
  const today = dayOf(now);
  const cutoff = now - COUNT_SHEET.keepDays * DAY_MS;
  const inRange = (day) => typeof day === "string" && DAY_KEY.test(day) && day <= today && dayMs(day) >= cutoff;

  const activeByDay = new Map();
  const staffByDay = new Map();
  const nonStaffByDay = new Map();
  const days = new Set();
  for (const row of Array.isArray(activity) ? activity : []) {
    const day = String(row?.day ?? "").slice(0, 10);
    if (!inRange(day)) continue;
    days.add(day);
    if (String(row?.active ?? "") !== "1" || typeof row?.person !== "string" || row.person === "") continue;
    if (!activeByDay.has(day)) activeByDay.set(day, new Set());
    activeByDay.get(day).add(row.person);
    if (String(row?.staff ?? "") === "1") {
      if (!staffByDay.has(day)) staffByDay.set(day, new Set());
      staffByDay.get(day).add(row.person);
    } else if (String(row?.staff ?? "") === "0") {
      if (!nonStaffByDay.has(day)) nonStaffByDay.set(day, new Set());
      nonStaffByDay.get(day).add(row.person);
    }
  }
  for (const row of Array.isArray(heldRows) ? heldRows : []) {
    const day = String(row?.day ?? "").slice(0, 10);
    if (inRange(day)) days.add(day);
  }

  const rows = [];
  for (const day of [...days].sort()) {
    const everyone = new Set();
    const staff = new Set();
    const nonStaffSet = new Set();
    const first = dayMs(day) - (WINDOW_DAYS - 1) * DAY_MS;
    for (let i = 0; i < WINDOW_DAYS; i += 1) {
      const at = dayOf(first + i * DAY_MS);
      for (const person of activeByDay.get(at) ?? []) everyone.add(person);
      for (const person of staffByDay.get(at) ?? []) staff.add(person);
      for (const person of nonStaffByDay.get(at) ?? []) nonStaffSet.add(person);
    }
    let nonStaff = 0;
    for (const person of everyone) if (nonStaffSet.has(person) && !staff.has(person)) nonStaff += 1;
    rows.push({ day, read_at: readAt(now), active: String(everyone.size), active_non_staff: String(nonStaff) });
  }
  return rows;
}

/**
 * The same rolling 7-day shape for returning people: distinct people with a `returning` 1 row on that day or any of
 * the 6 before, everyone and non-staff. Under 5 people reads `<5`.
 */
export function returningCountRows(activity, now, heldRows = []) {
  const today = dayOf(now);
  const cutoff = now - RETURNING_SHEET.keepDays * DAY_MS;
  const inRange = (day) => typeof day === "string" && DAY_KEY.test(day) && day <= today && dayMs(day) >= cutoff;

  const returningByDay = new Map();
  const staffByDay = new Map();
  const nonStaffByDay = new Map();
  const days = new Set();
  for (const row of Array.isArray(activity) ? activity : []) {
    const day = String(row?.day ?? "").slice(0, 10);
    if (!inRange(day)) continue;
    days.add(day);
    if (typeof row?.person !== "string" || row.person === "") continue;
    if (String(row?.staff ?? "") === "1") {
      if (!staffByDay.has(day)) staffByDay.set(day, new Set());
      staffByDay.get(day).add(row.person);
    } else if (String(row?.staff ?? "") === "0") {
      if (!nonStaffByDay.has(day)) nonStaffByDay.set(day, new Set());
      nonStaffByDay.get(day).add(row.person);
    }
    if (String(row?.returning ?? "") !== "1") continue;
    if (!returningByDay.has(day)) returningByDay.set(day, new Set());
    returningByDay.get(day).add(row.person);
  }
  for (const row of Array.isArray(heldRows) ? heldRows : []) {
    const day = String(row?.day ?? "").slice(0, 10);
    if (inRange(day)) days.add(day);
  }

  const rows = [];
  for (const day of [...days].sort()) {
    const everyone = new Set();
    const staff = new Set();
    const nonStaffSet = new Set();
    const first = dayMs(day) - (WINDOW_DAYS - 1) * DAY_MS;
    for (let i = 0; i < WINDOW_DAYS; i += 1) {
      const at = dayOf(first + i * DAY_MS);
      for (const person of returningByDay.get(at) ?? []) everyone.add(person);
      for (const person of staffByDay.get(at) ?? []) staff.add(person);
      for (const person of nonStaffByDay.get(at) ?? []) nonStaffSet.add(person);
    }
    let nonStaff = 0;
    for (const person of everyone) if (nonStaffSet.has(person) && !staff.has(person)) nonStaff += 1;
    rows.push({ day, read_at: readAt(now), returning: shown(everyone.size), returning_non_staff: shown(nonStaff) });
  }
  return rows;
}

/**
 * Days (UTC `day`) on which a sign-up falls in a group that a published grouped sign-up sheet masks as `<5`:
 * a hidden `ref` group (`signup-refs.csv`), product/channel group (`signup-sources.csv`), or sign-up cohort
 * (`cohorts.csv`). `sheets` names the grouped sheets actually published this run (`"refs"`, `"sources"`,
 * `"cohorts"`). A day outside the returned set adds no hidden group to the day's total.
 */
export function hiddenSignupDays(signups, { now, channels, isRef = () => false, sheets = new Set() } = {}) {
  const rows = (Array.isArray(signups) ? signups : []).filter((row) => typeof row?.person === "string" && row.person !== "");
  const known = channels instanceof Set ? channels : new Set(Array.isArray(channels) ? channels : []);
  const hiddenRows = new Set();

  if (sheets.has("refs")) {
    const all = new Map();
    const outside = new Map();
    const refOf = (row) => {
      const raw = typeof row.ref === "string" ? row.ref : "";
      return raw !== "" && isRef(raw) ? raw : NO_REF;
    };
    for (const row of rows) {
      const ref = refOf(row);
      if (!all.has(ref)) all.set(ref, new Set());
      all.get(ref).add(row.person);
      if (String(row.staff ?? "") === "0") {
        if (!outside.has(ref)) outside.set(ref, new Set());
        outside.get(ref).add(row.person);
      }
    }
    const hiddenAll = new Set([...all].filter(([, people]) => people.size < MIN_COUNT).map(([ref]) => ref));
    const hiddenOutside = new Set([...outside].filter(([, people]) => people.size < MIN_COUNT).map(([ref]) => ref));
    for (const row of rows) {
      const ref = refOf(row);
      if (hiddenAll.has(ref) || (String(row.staff ?? "") === "0" && hiddenOutside.has(ref))) hiddenRows.add(row);
    }
  }

  const sourceOf = (row) => {
    const channel = known.has(row.channel) ? row.channel : "unknown";
    return `${channel === "tex" ? "tex" : "context"}:${channel}`;
  };
  if (sheets.has("sources")) {
    const all = new Map();
    const outside = new Map();
    for (const row of rows) {
      const id = sourceOf(row);
      if (!all.has(id)) all.set(id, new Set());
      all.get(id).add(row.person);
      if (String(row.staff ?? "") === "0") {
        if (!outside.has(id)) outside.set(id, new Set());
        outside.get(id).add(row.person);
      }
    }
    const hiddenAll = new Set([...all].filter(([, people]) => people.size < MIN_COUNT).map(([id]) => id));
    const hiddenOutside = new Set([...outside].filter(([, people]) => people.size < MIN_COUNT).map(([id]) => id));
    for (const row of rows) {
      const id = sourceOf(row);
      if (hiddenAll.has(id) || (String(row.staff ?? "") === "0" && hiddenOutside.has(id))) hiddenRows.add(row);
    }
  }

  if (sheets.has("cohorts")) {
    const counts = new Map();
    const cohortOf = new Map();
    for (const row of rows) {
      // Same rows `cohortRows` counts: staff 1 and rows too old for the cohort sheet are left out.
      if (String(row.staff ?? "") === "1") continue;
      if (typeof row.day !== "string" || !DAY_KEY.test(row.day)) continue;
      const joined = dayMs(row.day);
      const week = mondayOf(joined);
      if (week < now - COHORT_KEEP_DAYS * DAY_MS) continue;
      const channel = known.has(row.channel) ? row.channel : "unknown";
      const id = `${dayOf(week)}:${channel === "tex" ? "tex" : "context"}:${channel}`;
      counts.set(id, (counts.get(id) ?? 0) + 1);
      cohortOf.set(row, id);
    }
    const hiddenIds = new Set([...counts].filter(([, count]) => count < MIN_COUNT).map(([id]) => id));
    for (const [row, id] of cohortOf) if (hiddenIds.has(id)) hiddenRows.add(row);
  }

  const days = new Set();
  for (const row of hiddenRows) {
    const day = typeof row.day === "string" ? row.day : "";
    if (DAY_KEY.test(day)) days.add(day);
  }
  return days;
}

/**
 * The last 30 days, oldest first, from sign-up and activity rows. A blank `staff` counts in the totals only.
 * `hiddenDays` are days whose sign-up columns are left blank because a grouped sheet hides one of their groups;
 * days not suppressed show `<5` under 5 and the exact count otherwise. Active columns are exact totals, as in
 * `active.csv`.
 */
export function dailyCountRows(signups, activity, now, { hiddenDays = new Set() } = {}) {
  const days = new Map();
  for (let back = 29; back >= 0; back -= 1) {
    days.set(dayOf(now - back * DAY_MS), { made: new Set(), madeOutside: new Set(), active: new Set(), activeOutside: new Set() });
  }
  const count = (row, all, outside) => {
    const day = days.get(row?.day);
    if (day === undefined || !row.person) return;
    day[all].add(row.person);
    if (String(row.staff ?? "") === "0") day[outside].add(row.person);
  };
  for (const row of signups) count(row, "made", "madeOutside");
  for (const row of activity) if (String(row?.active ?? "") === "1") count(row, "active", "activeOutside");
  return [...days].map(([day, d]) => ({
    day,
    read_at: readAt(now),
    sign_ups: hiddenDays.has(day) ? "" : shown(d.made.size),
    sign_ups_non_staff: hiddenDays.has(day) ? "" : shown(d.madeOutside.size),
    active: String(d.active.size),
    active_non_staff: String(d.activeOutside.size),
  }));
}

/**
 * Sign-ups by `ref` token over every sign-up row the run holds. A blank or invalid token is `(none)`; each person is
 * counted once per group; staff are left out of `sign_ups_non_staff`. Counts under 5 read `<5`.
 */
export function signupRefRows(signups, now, { isRef = () => false } = {}) {
  const groups = new Map(NAMED_REFS.map((ref) => [ref, { all: new Set(), outside: new Set() }]));
  for (const row of Array.isArray(signups) ? signups : []) {
    if (typeof row?.person !== "string" || row.person === "") continue;
    const raw = typeof row.ref === "string" ? row.ref : "";
    const ref = raw !== "" && isRef(raw) ? raw : NO_REF;
    const group = groups.get(ref) ?? { all: new Set(), outside: new Set() };
    group.all.add(row.person);
    if (String(row.staff ?? "") === "0") group.outside.add(row.person);
    groups.set(ref, group);
  }
  return [...groups].map(([ref, group]) => ({
    ref,
    read_at: readAt(now),
    sign_ups: shown(group.all.size),
    sign_ups_non_staff: shown(group.outside.size),
  })).sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
}

/**
 * Sign-ups by product and channel over every sign-up row the run holds: `tex` for the `tex` channel, else `context`;
 * a blank or unknown channel reads `unknown`. Counts under 5 read `<5`.
 */
export function signupSourceRows(signups, now, channels) {
  const known = channels instanceof Set ? channels : new Set(Array.isArray(channels) ? channels : []);
  const groups = new Map();
  for (const row of Array.isArray(signups) ? signups : []) {
    if (typeof row?.person !== "string" || row.person === "") continue;
    const channel = known.has(row.channel) ? row.channel : "unknown";
    const product = channel === "tex" ? "tex" : "context";
    const id = `${product}:${channel}`;
    const group = groups.get(id) ?? { id, product, channel, all: new Set(), outside: new Set() };
    group.all.add(row.person);
    if (String(row.staff ?? "") === "0") group.outside.add(row.person);
    groups.set(id, group);
  }
  return [...groups.values()].map((group) => ({
    id: group.id,
    product: group.product,
    channel: group.channel,
    read_at: readAt(now),
    sign_ups: shown(group.all.size),
    sign_ups_non_staff: shown(group.outside.size),
  })).sort((a, b) => (a.product === b.product ? (a.channel < b.channel ? -1 : a.channel > b.channel ? 1 : 0) : a.product < b.product ? -1 : 1));
}

/** Weekly sign-up cohorts with `read_at`, reusing the owners-only sheet's counts, `<5` masking and empty cells. */
export function cohortCountRows({ signups, activity, now, channels }) {
  const at = readAt(now);
  return cohortRows({ signups, activity, now, channels: channels instanceof Set ? channels : new Set(Array.isArray(channels) ? channels : []) })
    .map((row) => ({ ...row, read_at: at }));
}

/** Guest-chat conversions (the three-week total) with `read_at`; any count under 5 reads `<5`. */
export function guestConversionRows(stretch, now) {
  const at = readAt(now);
  return (Array.isArray(stretch) ? stretch : [])
    .filter((row) => typeof row?.start === "string" && DAY_KEY.test(row.start))
    .map((row) => ({ start: row.start, read_at: at, own_chat: shownValue(row.own_chat) }));
}

/** Whether `path` can be read by the whole team and by nobody wider: team in the member rendering, private to guests. */
async function teamOnly(client, path) {
  let audiences;
  try {
    audiences = await Promise.all(["member", "guest"].map((audience) => client.rules.get(audience)));
  } catch {
    return "unknown";
  }
  const member = audiences[0]?.rules ?? null;
  const guest = audiences[1]?.rules ?? null;
  if (member === null || guest === null) return "unknown";
  const parsedMember = parsedRules(member);
  const parsedGuest = parsedRules(guest);
  if (sealedCovers(path, parsedMember.rules) || sealedCovers(path, parsedGuest.rules)) return "wider";
  if (effectiveVisibility(path, parsedMember.rules, parsedMember.overrides) !== "team") return "wider";
  if (effectiveVisibility(path, parsedGuest.rules, parsedGuest.overrides) !== "private") return "wider";
  return "ok";
}

/** Writes one optional totals sheet, if somebody made it, preserving `read_at` on rows whose values did not change. */
async function writeCountSheet({ store, client, workspaceId, armedBy, reader, dataFolder, now }, spec, build) {
  const path = `${dataFolder}/${spec.folder}/${spec.file}`;
  const at = await sheetRowAt(client, reader, path, "");
  // A sheet that is not made, or whose row is not a valid file row, is off: nothing is written and the run goes on.
  if (at.missing) return {};
  if (at.result) return at;
  const visibility = await teamOnly(client, path);
  if (visibility === "unknown") return { result: failed(`Context couldn't check who can see ${path} just now; it will try again within the hour.`) };
  if (visibility === "wider") return { refused: `${path} is not team-only, so nothing was written`, present: true };
  const held = await readSheet(store, at.row.key, path);
  if (held.result) return held;
  const incoming = build(held.sheet.rows);
  const oldByKey = new Map((held.sheet.rows ?? []).map((row) => [String(row?.[spec.key] ?? "").trim(), row]));
  for (const row of incoming) {
    const old = oldByKey.get(String(row?.[spec.key] ?? "").trim());
    if (!old || String(old.read_at ?? "") === "") continue;
    const same = spec.columns.every((column) => column.name === "read_at" || String(old[column.name] ?? "") === String(row[column.name] ?? ""));
    if (same) row.read_at = String(old.read_at);
  }
  const sheet = held.sheet.columns.length > 0 ? (spec.derived === true ? { ...held.sheet, rows: [] } : held.sheet) : null;
  const merged = mergeSynced({ path, sheet, columns: spec.columns, incoming, key: spec.key, dateColumn: spec.date, now, keepDays: spec.keepDays });
  if (!merged.ok) return { refused: merged.refused, present: true };
  if (merged.text === held.text) return { present: true };
  const wrote = await writeOver({ store, client, workspaceId, armedBy, path, key: at.row.key, current: held.current, next: merged.text, now, details: { rows: merged.rows, added: merged.added, changed: merged.changed, from: "context usage" } });
  return wrote === null ? { present: true } : { ...wrote, present: true };
}

/**
 * Writes every team-readable totals sheet that somebody made, from the run's rows, skipping any whose source usage
 * sheet was held back. A sheet's refusal joins `refused`; a write failure stops there. Answers `{}` or `{result}`.
 */
export async function writeUsageCounts(at, { rows, pathOf, refused, channels, isRef }) {
  const held = (name) => refused.some((why) => why.includes(pathOf[name]));
  const activityOk = !held("activity");
  const signupsOk = !held("signups");
  const guestOk = !held("guestChats") && !held("guestStretch");
  // Grouped sign-up sheets go first so `daily.csv` knows which hidden groups are published and must not be differenced out.
  const published = new Set();
  const PUBLISHED_AS = new Map([
    [SIGNUP_REF_SHEET, "refs"],
    [SIGNUP_SOURCE_SHEET, "sources"],
    [COHORT_COUNTS_SHEET, "cohorts"],
  ]);
  const specs = [];
  if (activityOk) specs.push([COUNT_SHEET, (heldRows) => activeCountRows(rows.activity, at.now, heldRows)]);
  if (signupsOk) {
    specs.push([SIGNUP_REF_SHEET, () => signupRefRows(rows.signups, at.now, { isRef })]);
    specs.push([SIGNUP_SOURCE_SHEET, () => signupSourceRows(rows.signups, at.now, channels)]);
  }
  if (activityOk && signupsOk) specs.push([COHORT_COUNTS_SHEET, () => cohortCountRows({ signups: rows.signups, activity: rows.activity, now: at.now, channels })]);
  if (activityOk) specs.push([RETURNING_SHEET, (heldRows) => returningCountRows(rows.activity, at.now, heldRows)]);
  if (guestOk && Array.isArray(rows.guestStretch) && rows.guestStretch.length > 0) specs.push([GUEST_CONVERSION_SHEET, () => guestConversionRows(rows.guestStretch, at.now)]);
  if (activityOk && signupsOk) {
    specs.push([DAILY_SHEET, () => dailyCountRows(rows.signups, rows.activity, at.now, {
      hiddenDays: hiddenSignupDays(rows.signups, { now: at.now, channels, isRef, sheets: published }),
    })]);
  }
  for (const [spec, build] of specs) {
    const wrote = await writeCountSheet(at, spec, build);
    if (wrote.result) return wrote;
    if (wrote.refused) refused.push(wrote.refused);
    if (wrote.present) {
      const name = PUBLISHED_AS.get(spec);
      if (name !== undefined) published.add(name);
    }
  }
  return {};
}
