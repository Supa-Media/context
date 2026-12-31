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
 * that could be subtracted from its rows. Because `signup-refs.csv`, `signup-sources.csv` and the `signed_up` column
 * of `cohorts.csv` partition the same sign-up rows, masking each cell alone is not enough: the sum of one sheet would
 * be a total for the others, and each product/channel's cohort weeks sum to its `signup-sources.csv` row. When two or
 * more grouped sign-up sheets are published and any of them hides a group under 5 (or a cohort week whose
 * `signed_up` is still empty), each published grouped sign-up sheet suppresses at least one row's count cells, chosen
 * by a fixed label rule that does not depend on the counts, and may suppress more rows per channel below:
 * `signup-refs.csv` chooses its first row that is not `reddit`
 * or `reddit-community` (else its first named row), `signup-sources.csv` chooses its `unknown` channel row if it has
 * one (else its first row), and `cohorts.csv` chooses its first row, blanking that row's `signed_up` and every derived
 * count/percent cell beside it (`day1_active`, `week2_active`, `week2_percent`, `week4_active`, `week4_percent`), since
 * a shown active count or percentage would bound or recover the blanked `signed_up`. When both `signup-sources.csv` and
 * `cohorts.csv` are published, every product/channel with a hidden cohort group (or a blanked cohort row) also has
 * its source row blanked, and every blanked source row whose channel has no hidden cohort row has one cohort row
 * blanked as well, so no per-channel total or blank cell is pinned by the other sheet. A blank cell is suppressed and
 * carries no bound, so no sheet publishes a total or upper bound another sheet can be differenced against to name a
 * hidden group. With only one grouped sign-up sheet published there is nothing to difference it against, and only
 * its `<5` masking applies.
 *
 * `daily.csv`'s sign-up columns follow the same rule from the other side: when any grouped sign-up sheet is published
 * they are left blank on every row of the 30-day sheet (not just on the days a hidden group signed up, because the
 * pattern of blank days itself bounds and dates a hidden group). Only when no grouped sign-up sheet is published do
 * they show counts, under 5 read `<5`. `daily.csv`'s active columns are exact same-day distinct active counts
 * (texted or wrote that UTC day), not the rolling 7-day totals of `active.csv`. A row whose values did not change
 * keeps its `read_at`, so an unchanged run writes nothing.
 *
 * The grouped sign-up sheets and `daily.csv` are written as one transaction: `daily.csv` is written first, and a
 * refusal or write failure in any of them rolls back the sheets already written, each only over the version this run
 * wrote (leaving a newer edit alone and reporting it; leaving a blank `daily.csv` rather than a stale one if a
 * rollback itself fails). A failed put is re-read before rollback: if it landed, it is rolled back too, and if that
 * cannot be confirmed `daily.csv` is left blank rather than restored to numeric sign-up counts. When `daily.csv` is made but cannot be refreshed (its source sheet was held back or its
 * destination refused), or a made grouped sign-up sheet cannot be refreshed (its source was held back), no grouped
 * sign-up sheet is written either, so the published grouped set never mixes fresh and stale sheets.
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
 * Sign-ups and active people per UTC day, last 30 days only. Sign-up counts read `<5` under 5 and are blank on every
 * row while any grouped sign-up sheet is published; active counts are exact same-day distinct active people (not the
 * rolling 7-day totals of `active.csv`). A blank staff mark counts in the everyone columns only.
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
const dayMs = (day) => (typeof day === "string" && DAY_KEY.test(day) ? Date.parse(`${day}T00:00:00Z`) : Number.NaN);
/** A count a team sheet may show: under 5 people (zero included) reads `<5`. */
const shown = (count) => (count < MIN_COUNT ? HIDDEN : String(count));
const shownValue = (value) => {
  const count = typeof value === "number" ? value : Number(String(value ?? "").trim());
  return Number.isInteger(count) && count >= MIN_COUNT ? String(count) : HIDDEN;
};
const asSet = (value) => (value instanceof Set ? value : new Set(Array.isArray(value) ? value : []));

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

const refOf = (row, isRef) => {
  const raw = typeof row?.ref === "string" ? row.ref : "";
  return raw !== "" && isRef(raw) ? raw : NO_REF;
};
const sourceOf = (row, known) => {
  const channel = known.has(row?.channel) ? row.channel : "unknown";
  return `${channel === "tex" ? "tex" : "context"}:${channel}`;
};

/** Distinct people per `ref` group, all and non-staff. The named Reddit rows are always present, even empty. */
function refGroupStats(signups, isRef) {
  const groups = new Map(NAMED_REFS.map((ref) => [ref, { all: new Set(), outside: new Set() }]));
  for (const row of Array.isArray(signups) ? signups : []) {
    if (typeof row?.person !== "string" || row.person === "") continue;
    const ref = refOf(row, isRef);
    const group = groups.get(ref) ?? { all: new Set(), outside: new Set() };
    group.all.add(row.person);
    if (String(row.staff ?? "") === "0") group.outside.add(row.person);
    groups.set(ref, group);
  }
  return groups;
}

/** Distinct people per product/channel group, all and non-staff. */
function sourceGroupStats(signups, known) {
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
  return groups;
}

/** Sign-up rows per cohort id, matching `cohortRows`: staff 1 and rows whose week is past the kept range are out. */
function cohortGroupStats(signups, now, known) {
  const groups = new Map();
  for (const row of Array.isArray(signups) ? signups : []) {
    const joined = dayMs(row?.day);
    if (!Number.isFinite(joined) || String(row?.staff ?? "") === "1") continue;
    const week = mondayOf(joined);
    if (week < now - COHORT_KEEP_DAYS * DAY_MS) continue;
    const channel = known.has(row?.channel) ? row.channel : "unknown";
    const product = channel === "tex" ? "tex" : "context";
    const id = `${dayOf(week)}:${product}:${channel}`;
    const sourceId = `${product}:${channel}`;
    const group = groups.get(id) ?? { id, week, count: 0, sourceId };
    group.count += 1;
    groups.set(id, group);
  }
  return groups;
}

/**
 * The hidden groups of each published grouped sign-up sheet (`"refs"`, `"sources"`, `"cohorts"`): a group whose
 * everyone or non-staff count is under 5, or a cohort week whose `signed_up` cell is still empty (the current week).
 */
function hiddenSignupGroups(signups, { now, channels, isRef, sheets }) {
  const rows = Array.isArray(signups) ? signups : [];
  const known = asSet(channels);
  const hidden = {
    any: false,
    refs: { hiddenAll: new Set(), hiddenOutside: new Set() },
    sources: { hiddenAll: new Set(), hiddenOutside: new Set() },
    cohorts: new Set(),
  };
  if (sheets.has("refs")) {
    for (const [ref, group] of refGroupStats(rows, isRef)) {
      if (group.all.size < MIN_COUNT) hidden.refs.hiddenAll.add(ref);
      if (group.outside.size < MIN_COUNT) hidden.refs.hiddenOutside.add(ref);
    }
    if (hidden.refs.hiddenAll.size > 0 || hidden.refs.hiddenOutside.size > 0) hidden.any = true;
  }
  if (sheets.has("sources")) {
    for (const [id, group] of sourceGroupStats(rows, known)) {
      if (group.all.size < MIN_COUNT) hidden.sources.hiddenAll.add(id);
      if (group.outside.size < MIN_COUNT) hidden.sources.hiddenOutside.add(id);
    }
    if (hidden.sources.hiddenAll.size > 0 || hidden.sources.hiddenOutside.size > 0) hidden.any = true;
  }
  if (sheets.has("cohorts")) {
    for (const [id, group] of cohortGroupStats(rows, now, known)) {
      // `cohortRows` leaves `signed_up` empty until the week is over, so a young week is hidden at any count.
      const young = now < group.week + 7 * DAY_MS;
      if (group.count < MIN_COUNT || young) hidden.cohorts.add(id);
    }
    if (hidden.cohorts.size > 0) hidden.any = true;
  }
  return hidden;
}

/**
 * Days (UTC `day`) on which a sign-up falls in a group that a published grouped sign-up sheet masks as `<5`:
 * a hidden `ref` group (`signup-refs.csv`), product/channel group (`signup-sources.csv`), or sign-up cohort
 * (`cohorts.csv`, including a young week whose signed-up cell is still empty). `sheets` names the grouped sheets
 * actually published. A day outside the returned set adds no hidden group to the day's total. Malformed dates are
 * skipped, as `cohortRows` skips them.
 */
export function hiddenSignupDays(signups, { now, channels, isRef = () => false, sheets = new Set() } = {}) {
  const rows = Array.isArray(signups) ? signups : [];
  const known = asSet(channels);
  const names = asSet(sheets);
  const hidden = hiddenSignupGroups(rows, { now, channels: known, isRef, sheets: names });
  const days = new Set();
  const addDay = (row) => {
    const day = typeof row?.day === "string" ? row.day : "";
    if (DAY_KEY.test(day) && Number.isFinite(dayMs(day))) days.add(day);
  };

  if (names.has("refs")) {
    for (const row of rows) {
      if (typeof row?.person !== "string" || row.person === "") continue;
      const ref = refOf(row, isRef);
      if (hidden.refs.hiddenAll.has(ref) || (String(row.staff ?? "") === "0" && hidden.refs.hiddenOutside.has(ref))) addDay(row);
    }
  }
  if (names.has("sources")) {
    for (const row of rows) {
      if (typeof row?.person !== "string" || row.person === "") continue;
      const id = sourceOf(row, known);
      if (hidden.sources.hiddenAll.has(id) || (String(row.staff ?? "") === "0" && hidden.sources.hiddenOutside.has(id))) addDay(row);
    }
  }
  if (names.has("cohorts")) {
    for (const row of rows) {
      if (String(row?.staff ?? "") === "1") continue;
      const joined = dayMs(row?.day);
      if (!Number.isFinite(joined)) continue;
      const week = mondayOf(joined);
      if (week < now - COHORT_KEEP_DAYS * DAY_MS) continue;
      const channel = known.has(row?.channel) ? row.channel : "unknown";
      const id = `${dayOf(week)}:${channel === "tex" ? "tex" : "context"}:${channel}`;
      if (hidden.cohorts.has(id)) addDay(row);
    }
  }
  return days;
}

/**
 * Which rows of the published grouped sign-up sheets get blank count cells, and whether any group is hidden. One row
 * per published sheet is chosen by a fixed label rule independent of the counts, so a blank cell's value is not
 * bounded by anything the sheet shows and no outside total can be subtracted to name a hidden group. `cohorts.csv`
 * and `signup-sources.csv` also share a total for every product/channel (the channel's cohort weeks sum to its source
 * row), so when both are published every channel with a hidden cohort group, or with a blanked cohort row, also has
 * its source row blanked; and a channel whose source row is blanked without a hidden cohort row has one of its cohort
 * rows blanked too, so neither blank can be pinned by the other sheet. With fewer than two grouped sheets published
 * there is nothing to difference against, so nothing is blanked.
 */
export function signupSuppression({ signups, now, channels, isRef = () => false, sheets = new Set() } = {}) {
  const rows = Array.isArray(signups) ? signups : [];
  const known = asSet(channels);
  const names = asSet(sheets);
  const hidden = hiddenSignupGroups(rows, { now, channels: known, isRef, sheets: names });
  const blank = { refs: new Set(), sources: new Set(), cohorts: new Set() };
  if (names.size >= 2 && hidden.any) {
    const cohortGroups = names.has("cohorts") ? cohortGroupStats(rows, now, known) : new Map();
    if (names.has("refs")) {
      const built = signupRefRows(rows, now, { isRef });
      const pick = built.find((row) => !NAMED_REFS.includes(row.ref)) ?? built[0];
      if (pick) blank.refs.add(pick.ref);
    }
    if (names.has("sources")) {
      const built = signupSourceRows(rows, now, known);
      const pick = built.find((row) => row.channel === "unknown") ?? built[0];
      if (pick) blank.sources.add(pick.id);
    }
    if (names.has("cohorts")) {
      const ids = [...cohortGroups.keys()].sort();
      if (ids.length > 0) blank.cohorts.add(ids[0]);
    }
    if (names.has("sources") && names.has("cohorts")) {
      const cohortIdsBySource = new Map();
      for (const id of [...cohortGroups.keys()].sort()) {
        const sourceId = cohortGroups.get(id).sourceId;
        if (!cohortIdsBySource.has(sourceId)) cohortIdsBySource.set(sourceId, []);
        cohortIdsBySource.get(sourceId).push(id);
      }
      const hiddenCohortSources = new Set();
      for (const id of hidden.cohorts) {
        const group = cohortGroups.get(id);
        if (group) hiddenCohortSources.add(group.sourceId);
      }
      for (const id of blank.cohorts) {
        const group = cohortGroups.get(id);
        if (group) blank.sources.add(group.sourceId);
      }
      for (const sourceId of hiddenCohortSources) blank.sources.add(sourceId);
      for (const sourceId of blank.sources) {
        const ids = cohortIdsBySource.get(sourceId);
        if (!ids || ids.length === 0) continue;
        if (hiddenCohortSources.has(sourceId)) continue;
        if (ids.some((id) => blank.cohorts.has(id))) continue;
        blank.cohorts.add(ids[0]);
      }
    }
  }
  return { anyHidden: hidden.any, blank };
}

/**
 * The last 30 days, oldest first, from sign-up and activity rows. A blank `staff` counts in the totals only.
 * `blankSignups` leaves both sign-up columns blank on every row (used while any grouped sign-up sheet is published so
 * no day, and no pattern of days, can be differenced against it); otherwise `hiddenDays` blanks those days and the
 * rest show `<5` under 5 and the exact count otherwise. Active columns are exact same-day distinct counts.
 */
export function dailyCountRows(signups, activity, now, { hiddenDays = new Set(), blankSignups = false } = {}) {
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
  for (const row of Array.isArray(signups) ? signups : []) count(row, "made", "madeOutside");
  for (const row of Array.isArray(activity) ? activity : []) if (String(row?.active ?? "") === "1") count(row, "active", "activeOutside");
  return [...days].map(([day, d]) => {
    const blank = blankSignups || hiddenDays.has(day);
    return {
      day,
      read_at: readAt(now),
      sign_ups: blank ? "" : shown(d.made.size),
      sign_ups_non_staff: blank ? "" : shown(d.madeOutside.size),
      active: String(d.active.size),
      active_non_staff: String(d.activeOutside.size),
    };
  });
}

/**
 * Sign-ups by `ref` token over every sign-up row the run holds. A blank or invalid token is `(none)`; each person is
 * counted once per group; staff are left out of `sign_ups_non_staff`. Counts under 5 read `<5`; `blank` refs have
 * both count cells left blank for complementary suppression.
 */
export function signupRefRows(signups, now, { isRef = () => false, blank = new Set() } = {}) {
  const blankSet = asSet(blank);
  return [...refGroupStats(signups, isRef)].map(([ref, group]) => ({
    ref,
    read_at: readAt(now),
    sign_ups: blankSet.has(ref) ? "" : shown(group.all.size),
    sign_ups_non_staff: blankSet.has(ref) ? "" : shown(group.outside.size),
  })).sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
}

/**
 * Sign-ups by product and channel over every sign-up row the run holds: `tex` for the `tex` channel, else `context`;
 * a blank or unknown channel reads `unknown`. Counts under 5 read `<5`; `blank` ids have both count cells left blank.
 */
export function signupSourceRows(signups, now, channels, { blank = new Set() } = {}) {
  const known = asSet(channels);
  const blankSet = asSet(blank);
  return [...sourceGroupStats(signups, known).values()].map((group) => ({
    id: group.id,
    product: group.product,
    channel: group.channel,
    read_at: readAt(now),
    sign_ups: blankSet.has(group.id) ? "" : shown(group.all.size),
    sign_ups_non_staff: blankSet.has(group.id) ? "" : shown(group.outside.size),
  })).sort((a, b) => (a.product === b.product ? (a.channel < b.channel ? -1 : a.channel > b.channel ? 1 : 0) : a.product < b.product ? -1 : 1));
}

/** Weekly sign-up cohorts with `read_at`, reusing the owners-only sheet's counts, `<5` masking and empty cells.
 * A `blank` id blanks the row's whole count/percent block: a shown active count or percentage beside a blank
 * `signed_up` would bound or recover it (and defeat complementary suppression). */
export function cohortCountRows({ signups, activity, now, channels, blank = new Set() }) {
  const at = readAt(now);
  const blankSet = asSet(blank);
  return cohortRows({ signups, activity, now, channels: asSet(channels) })
    .map((row) => (blankSet.has(row.id)
      ? { ...row, signed_up: "", day1_active: "", week2_active: "", week2_percent: "", week4_active: "", week4_percent: "", read_at: at }
      : { ...row, read_at: at }));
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

const SPEC_BY_NAME = Object.freeze({
  active: COUNT_SHEET,
  refs: SIGNUP_REF_SHEET,
  sources: SIGNUP_SOURCE_SHEET,
  cohorts: COHORT_COUNTS_SHEET,
  returning: RETURNING_SHEET,
  guest: GUEST_CONVERSION_SHEET,
  daily: DAILY_SHEET,
});
const GROUPED = new Set(["refs", "sources", "cohorts"]);
const COMMIT_ORDER = ["daily", "refs", "sources", "cohorts", "guest", "active", "returning"];

/** Check one optional team sheet's destination and read what it holds, without writing. */
async function preflightCountSheet({ store, client, reader, dataFolder }, name) {
  const spec = SPEC_BY_NAME[name];
  const path = `${dataFolder}/${spec.folder}/${spec.file}`;
  const at = await sheetRowAt(client, reader, path, "");
  if (at.missing) {
    if (at.malformed) return { status: "error", result: failed(`Nothing was written: ${path} is not a valid file sheet, so the team count sheets were left alone.`) };
    return { status: "off", path };
  }
  if (at.result) return { status: "error", result: at.result };
  const visibility = await teamOnly(client, path);
  if (visibility === "unknown") return { status: "error", result: failed(`Context couldn't check who can see ${path} just now; it will try again within the hour.`) };
  if (visibility === "wider") return { status: "refused", path, message: `${path} is not team-only, so nothing was written` };
  const held = await readSheet(store, at.row.key, path);
  if (held.result) return { status: "error", result: held.result };
  return { status: "ok", path, key: at.row.key, held };
}

/** Merge one sheet's incoming rows over what it holds, preserving `read_at` on rows whose values did not change. */
function prepareMerged(at, name, pre, incoming) {
  const spec = SPEC_BY_NAME[name];
  const { held, path, key } = pre;
  const oldByKey = new Map((held.sheet.rows ?? []).map((row) => [String(row?.[spec.key] ?? "").trim(), row]));
  const rows = incoming.map((row) => ({ ...row }));
  for (const row of rows) {
    const old = oldByKey.get(String(row?.[spec.key] ?? "").trim());
    if (!old || String(old.read_at ?? "") === "") continue;
    const same = spec.columns.every((column) => column.name === "read_at" || String(old[column.name] ?? "") === String(row[column.name] ?? ""));
    if (same) row.read_at = String(old.read_at);
  }
  const sheet = held.sheet.columns.length > 0 ? (spec.derived === true ? { ...held.sheet, rows: [] } : held.sheet) : null;
  const merged = mergeSynced({ path, sheet, columns: spec.columns, incoming: rows, key: spec.key, dateColumn: spec.date, now: at.now, keepDays: spec.keepDays });
  if (!merged.ok) return { ok: false, refused: merged.refused };
  return { ok: true, name, path, key, held, merged, changed: merged.text !== held.text, oldRows: held.sheet.rows.length };
}

/** Put back the team count sheets written so far in this run, the ones written last first. */
async function rollbackCountSheets(at, committed, { unsafeToRestoreDaily: initialUnsafe = false } = {}) {
  const failedPaths = [];
  let unsafeToRestoreDaily = initialUnsafe;
  let dailyLeftAsWritten = false;
  let dailyLeftChanged = false;
  let dailyLeftUnrestored = false;
  for (const entry of [...committed].reverse()) {
    if (entry.isDaily && unsafeToRestoreDaily) {
      // A grouped sheet stayed at its new version: leave the new blank daily.csv rather than a stale numeric one.
      dailyLeftAsWritten = true;
      continue;
    }
    let failure = null;
    try {
      // Only over the version this run wrote: if someone edited it after, that newer version wins and rollback
      // reports it as not put back.
      if (typeof entry.etag !== "string" || entry.etag === "") {
        failure = "failed";
      } else {
        const wrote = await writeOver({
          store: at.store, client: at.client, workspaceId: at.workspaceId, armedBy: at.armedBy,
          path: entry.path, key: entry.key, current: { etag: entry.etag }, next: entry.oldText, now: at.now,
          details: { rows: entry.oldRows, added: 0, changed: 0, from: "context usage", rollback: true },
        });
        if (wrote.result) failure = typeof wrote.result.said === "string" && wrote.result.said.includes("changed while the sync ran") ? "changed" : "failed";
      }
    } catch {
      failure = "failed";
    }
    if (failure !== null) {
      failedPaths.push(entry.path);
      if (!entry.isDaily) unsafeToRestoreDaily = true;
      else if (failure === "changed") dailyLeftChanged = true;
      else dailyLeftUnrestored = true;
    }
  }
  return { count: committed.length, failedPaths, dailyLeftAsWritten, dailyLeftChanged, dailyLeftUnrestored };
}

/**
 * Writes every team-readable totals sheet that somebody made, from the run's rows, skipping any whose source usage
 * sheet was held back. A sheet's refusal joins `refused`; a write failure rolls back what this run wrote. Answers `{}`
 * or `{result}`.
 */
export async function writeUsageCounts(at, { rows, pathOf, refused, channels, isRef }) {
  const heldSource = (name) => refused.some((why) => why.includes(pathOf[name]));
  const activityOk = !heldSource("activity");
  const signupsOk = !heldSource("signups");
  const guestOk = !heldSource("guestChats") && !heldSource("guestStretch");
  // Every row the owners-only three-week sheet holds after this run (including a due row just written), so a team
  // guest-conversions.csv made later, or one whose write failed, is backfilled from it on the next run.
  const guestRows = Array.isArray(rows.guestStretchAll) ? rows.guestStretchAll : rows.guestStretch;

  const enabled = new Set();
  if (activityOk) {
    enabled.add("active");
    enabled.add("returning");
  }
  if (signupsOk) {
    enabled.add("refs");
    enabled.add("sources");
  }
  if (activityOk && signupsOk) {
    enabled.add("cohorts");
    enabled.add("daily");
  }
  if (guestOk && Array.isArray(guestRows) && guestRows.length > 0) enabled.add("guest");

  // Preflight every enabled sheet. Whenever signups are readable, also preflight every grouped sheet (even one this
  // run cannot refresh) and daily, so a made sheet that would stay stale can gate the grouped writes.
  const preflightNames = new Set(enabled);
  if (signupsOk) {
    for (const name of GROUPED) preflightNames.add(name);
    preflightNames.add("daily");
  }
  const pre = {};
  for (const name of preflightNames) {
    const got = await preflightCountSheet(at, name);
    if (got.status === "error") return { result: got.result };
    pre[name] = got;
  }
  for (const name of Object.keys(pre)) {
    if (pre[name].status === "refused") refused.push(pre[name].message);
  }

  const groupedEnabled = [...enabled].filter((name) => GROUPED.has(name));
  const dailyPre = pre.daily;
  const dailyMade = dailyPre !== undefined && dailyPre.status !== "off";
  const dailyUsable = dailyPre !== undefined && dailyPre.status === "ok" && enabled.has("daily");
  let blockGroupedAndDaily = false;

  // A made daily.csv that cannot be refreshed this run must not sit beside newly written grouped sign-up sheets.
  if (dailyMade && !dailyUsable) {
    blockGroupedAndDaily = true;
    if (dailyPre.status === "refused") {
      for (const name of groupedEnabled) {
        if (pre[name]?.status === "ok") refused.push(`${pre[name].path} was not written because ${dailyPre.path} was refused`);
      }
    } else if (dailyPre.status === "ok") {
      const why = !activityOk ? pathOf.activity : pathOf.signups;
      refused.push(`${dailyPre.path} was not refreshed because ${why} was held back, so the team sign-up sheets were not written`);
    }
  }
  // If an enabled grouped sign-up sheet was refused, skip the other grouped sheets and daily.csv too.
  const refusedGrouped = groupedEnabled.filter((name) => pre[name]?.status === "refused");
  if (refusedGrouped.length > 0) {
    blockGroupedAndDaily = true;
    const firstPath = pre[refusedGrouped[0]].path;
    for (const name of groupedEnabled) {
      if (!refusedGrouped.includes(name) && pre[name]?.status === "ok") refused.push(`${pre[name].path} was not written because ${firstPath} was refused`);
    }
    if (dailyUsable) refused.push(`${dailyPre.path} was not written because ${firstPath} was refused`);
  }
  // A made grouped sign-up sheet this run cannot refresh (its source was held back) is stale on disk: publishing any
  // fresh grouped sheet or daily.csv beside it could mix suppression schemes or mislabel the population.
  const staleGrouped = [...GROUPED].filter((name) => {
    const got = pre[name];
    return got !== undefined && got.status !== "off" && !(got.status === "ok" && enabled.has(name)) && !refusedGrouped.includes(name);
  });
  if (staleGrouped.length > 0) {
    blockGroupedAndDaily = true;
    const first = staleGrouped[0];
    const firstPath = pre[first].path;
    if (pre[first].status !== "refused") {
      const why = !signupsOk ? pathOf.signups : !activityOk ? pathOf.activity : "a source it reads";
      for (const name of staleGrouped) {
        if (pre[name].status === "ok") refused.push(`${pre[name].path} was not refreshed because ${why} was held back, so the team sign-up sheets were not written`);
      }
      for (const name of groupedEnabled) {
        if (pre[name]?.status === "ok" && !staleGrouped.includes(name)) refused.push(`${pre[name].path} was not written because ${firstPath} was not refreshed`);
      }
      if (dailyUsable) refused.push(`${dailyPre.path} was not written because ${firstPath} was not refreshed`);
    } else {
      for (const name of groupedEnabled) {
        if (pre[name]?.status === "ok") refused.push(`${pre[name].path} was not written because ${firstPath} was refused`);
      }
      if (dailyUsable) refused.push(`${dailyPre.path} was not written because ${firstPath} was refused`);
    }
  }

  const writeNames = [...enabled].filter((name) => {
    if (pre[name]?.status !== "ok") return false;
    if (blockGroupedAndDaily && (GROUPED.has(name) || name === "daily")) return false;
    return true;
  });
  const publishedGrouped = writeNames.filter((name) => GROUPED.has(name));
  const suppression = signupSuppression({ signups: rows.signups, now: at.now, channels, isRef, sheets: new Set(publishedGrouped) });

  const build = (name) => {
    if (name === "active") return activeCountRows(rows.activity, at.now, pre.active.held.sheet.rows);
    if (name === "refs") return signupRefRows(rows.signups, at.now, { isRef, blank: suppression.blank.refs });
    if (name === "sources") return signupSourceRows(rows.signups, at.now, channels, { blank: suppression.blank.sources });
    if (name === "cohorts") return cohortCountRows({ signups: rows.signups, activity: rows.activity, now: at.now, channels, blank: suppression.blank.cohorts });
    if (name === "returning") return returningCountRows(rows.activity, at.now, pre.returning.held.sheet.rows);
    if (name === "guest") return guestConversionRows(guestRows, at.now);
    return dailyCountRows(rows.signups, rows.activity, at.now, { blankSignups: publishedGrouped.length > 0 });
  };

  const prepared = new Map();
  let mergeBlocked = null;
  for (const name of writeNames) {
    const result = prepareMerged(at, name, pre[name], build(name));
    if (!result.ok) {
      refused.push(result.refused);
      if ((GROUPED.has(name) || name === "daily") && mergeBlocked === null) mergeBlocked = { name, path: pre[name].path };
      continue;
    }
    prepared.set(name, result);
  }
  if (mergeBlocked !== null) {
    for (const [name, p] of prepared) {
      if ((GROUPED.has(name) || name === "daily") && name !== mergeBlocked.name) refused.push(`${p.path} was not written because ${mergeBlocked.path} was refused`);
    }
    for (const name of [...prepared.keys()]) if (GROUPED.has(name) || name === "daily") prepared.delete(name);
  }

  const committed = [];
  for (const name of COMMIT_ORDER) {
    const p = prepared.get(name);
    if (!p || !p.changed) continue;
    const wrote = await writeOver({
      store: at.store, client: at.client, workspaceId: at.workspaceId, armedBy: at.armedBy,
      path: p.path, key: p.key, current: p.held.current, next: p.merged.text, now: at.now,
      details: { rows: p.merged.rows, added: p.merged.added, changed: p.merged.changed, from: "context usage" },
    });
    if (wrote.result) {
      // A put can land in storage and still answer with an error (a lost response). Re-read before deciding: a
      // landed grouped sheet must be rolled back too, and if that cannot be confirmed, daily.csv must stay blank
      // rather than be restored to numeric sign-up counts beside a grouped sheet that may be published.
      let groupMayHaveLanded = false;
      if (GROUPED.has(name) || name === "daily") {
        try {
          const after = await readSheet(at.store, p.key, p.path);
          if (after.result) {
            groupMayHaveLanded = GROUPED.has(name);
          } else if (after.text === p.merged.text) {
            const etag = String(after.current?.etag ?? after.current?.httpEtag ?? "");
            committed.push({ name, path: p.path, key: p.key, oldText: p.held.text, oldRows: p.oldRows, isDaily: name === "daily", etag });
          } else if (after.text !== p.held.text && GROUPED.has(name)) {
            groupMayHaveLanded = true;
          }
        } catch {
          groupMayHaveLanded = GROUPED.has(name);
        }
      }
      const base = wrote.result?.said ?? "Context couldn't write the team count sheets just now; it will try again within the hour.";
      const where = base.includes(p.path) ? base : `${base} (${p.path})`;
      const rolled = await rollbackCountSheets(at, committed, { unsafeToRestoreDaily: groupMayHaveLanded });
      const left = rolled.dailyLeftAsWritten
        ? " daily.csv was left as written (without numeric sign-up counts)."
        : rolled.dailyLeftChanged
          ? " daily.csv was left as it now stands because it changed after this run wrote it."
          : rolled.dailyLeftUnrestored
            ? " daily.csv was left as it now stands."
            : "";
      const restoredCount = rolled.count - (rolled.dailyLeftAsWritten ? 1 : 0);
      const restored = rolled.failedPaths.length === 0
        ? restoredCount > 0
          ? `${left ? "The other " : "The "}team count sheets written this run were put back as they were.`
          : ""
        : `Could not put back ${rolled.failedPaths.join(", ")}.`;
      const said = rolled.count === 0 ? where : `${where}${restored ? ` ${restored}` : ""}${left}`;
      return { result: failed(said) };
    }
    committed.push({ name, path: p.path, key: p.key, oldText: p.held.text, oldRows: p.oldRows, isDaily: name === "daily", etag: wrote.etag });
  }
  return {};
}
