/**
 * Group-chat guests who start their own chat with Tex, in the Context usage source (`guest-chats.csv`; @supa SUPA-348):
 * one row per week, how many guests sent a group text that made Tex start working, tagged or not. How many of them then
 * texted Tex 1:1 within 7 days is one total over three weeks at a time (`guest-chats-3-weeks.csv`), because a week's is
 * too small to show. The control plane counts both (`apps/convex/functions/lib/guestOwnChats.ts`), where the guests'
 * numbers stay, and answers a count under 5 as null: here it reads `<5`, as in `cohorts.csv`.
 *
 * The run asks for each count only while its sheet is there, so removing the sheet is the off switch on both sides.
 *
 * Two sheets of the same people can give away a number one of them hides: weeks of 5, 5 and `<5` beside a total of 14
 * leave exactly 4. So the weekly sheet no longer writes `own_chat`, no two totals share a day, and a total is never
 * written over a week whose `own_chat` the weekly sheet still shows (`dueStretch`).
 */

import { HIDDEN, MIN_COUNT, mondayOf } from "./usageCohorts.js";

export const GUEST_CHAT_SHEET = Object.freeze({
  file: "guest-chats.csv",
  key: "week",
  date: "week",
  keepDays: 400,
  optional: true,
  rows: "the count of group-chat guests who start their own chat",
  columns: [
    { name: "week", type: "date" },
    // Text, not numbers: a count can read `<5`.
    { name: "guests", type: "text" },
    // No `own_chat`: a column the source does not name keeps what the sheet already says (`mergeSynced`), and naming it
    // here with nothing in it would blank those cells.
    { name: "final", type: "number" },
  ],
});

export const GUEST_STRETCH_SHEET = Object.freeze({
  file: "guest-chats-3-weeks.csv",
  key: "start",
  date: "start",
  keepDays: 400,
  optional: true,
  rows: "the three-week count of group-chat guests who start their own chat",
  columns: [
    { name: "start", type: "date" },
    // Text, not a number: it can read `<5`.
    { name: "own_chat", type: "text" },
  ],
});

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
/**
 * The Monday the first three weeks begin; one follows every 21 days. Fixed here and never worked out from the sheet,
 * because the app makes a missing sheet again, empty, and a total begun on another day would overlap one somebody has
 * seen. It may change to 2026-12-07, if this is not live by 2026-12-29, only while no row has ever been written.
 */
export const FIRST_STRETCH = "2026-11-30";
/** The last week whose `own_chat` the weekly sheet wrote. In it and before, an empty one can't be checked. */
export const LAST_WEEKLY_OWN_CHAT = "2026-12-21";
const STRETCH_WEEKS = 3;
/** A total is written on day 28 or 29 after its Monday: its last guest has had 7 days, and no mark is deleted yet. */
const DUE_DAY = 28;
const GONE_DAY = 30;

const dayText = (ms) => new Date(ms).toISOString().slice(0, 10);
const cell = (value) => String(value ?? "").trim();

/**
 * The three weeks whose total this run may ask for, by their Monday, or null. `weekly` and `written` are the rows the
 * two sheets hold, null for a sheet that is not there. None is due when:
 * - today is not day 28 or 29 of one on the fixed dates: one missed is never made up;
 * - its row is written already: a row is never written twice;
 * - the weekly sheet can't be checked: it is not there, or lacks one of the three weeks, or has no `own_chat` for a week
 *   it used to write one for;
 * - one of the weeks shows an `own_chat` of its own there, which beside the total would give the others away.
 */
export function dueStretch({ now, weekly, written, first = FIRST_STRETCH }) {
  if (!Array.isArray(weekly) || !Array.isArray(written)) return null;
  const from = Date.parse(`${first}T00:00:00Z`);
  const length = STRETCH_WEEKS * WEEK_MS;
  const start = from + Math.floor((now - DUE_DAY * DAY_MS - from) / length) * length;
  if (start < from || now >= start + GONE_DAY * DAY_MS) return null;
  if (written.some((row) => cell(row?.start) === dayText(start))) return null;
  for (let week = start; week < start + length; week += WEEK_MS) {
    const rows = weekly.filter((row) => cell(row?.week) === dayText(week));
    if (rows.length === 0) return null;
    for (const row of rows) {
      const own = cell(row.own_chat);
      if (own !== HIDDEN && (own !== "" || dayText(week) <= LAST_WEEKLY_OWN_CHAT)) return null;
    }
  }
  return dayText(start);
}

/** The answer as the longer sheet's row: only for the Monday asked for, and nothing else it carries. */
export function guestStretchRows(answer, asked) {
  return typeof asked === "string" && answer?.start === asked ? [{ start: asked, own_chat: shown(answer.ownChat) }] : [];
}

/** A count as the sheet shows it. Anything that is not a whole number of 5 or more is hidden, whatever was answered. */
const shown = (count) => (Number.isInteger(count) && count >= MIN_COUNT ? String(count) : HIDDEN);

/** The export's weeks as rows: a Monday, the guests and whether the week is final. Nothing else it carries is written. */
export function guestChatRows(weeks) {
  const rows = [];
  for (const entry of Array.isArray(weeks) ? weeks : []) {
    const at = typeof entry?.week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(entry.week) ? Date.parse(`${entry.week}T00:00:00Z`) : Number.NaN;
    if (!Number.isFinite(at) || mondayOf(at) !== at) continue;
    rows.push({ week: entry.week, guests: shown(entry.guests), final: entry.final === true ? "1" : "0" });
  }
  return rows;
}

/**
 * What a run says when the export was cut. The guest count starts again from the newest chats every run, so nothing reads
 * the rest of it later, as the other lists do (`listsCut`; an older control plane sends only `cut`).
 */
export function cutSaid(exported) {
  const guests = exported.guestChatsCut === true;
  const said = [];
  if (!guests || exported.listsCut === true) said.push("Some rows were written, but there were more than one read holds; the next run reads the rest.");
  if (guests) said.push("There were more group chats or guests than one run can count, so some or all weeks in guest-chats.csv weren't updated. Each run starts that count again, so the next one may not update them either.");
  return said.join(" ");
}

/** What a run says when the longer count stopped at a limit: its row is left out, never written short. */
export const STRETCH_CUT = `There were more group chats or guests than one run can count, so ${GUEST_STRETCH_SHEET.file} has no new row.`;
