/**
 * Weekly sign-up cohorts in the Context usage source (`cohorts.csv`; @supa SUPA-350): of each week's sign-ups, how many
 * came back in week 2 (days 8 to 14 after sign-up) and week 4 (days 22 to 28), by product and sign-up channel. Worked
 * out by the run from the two sheets it already keeps (`sign-ups.csv`, `activity.csv`), so it asks the control plane
 * for nothing.
 *
 * Counts only, and never a small one: any count under `MIN_COUNT` people, zero included, reads `<5`, and a percentage
 * is written only when both of its counts are at least that, so it can't give a hidden count back. No total row is
 * written either: a total less its other rows would. Staff and synthetic accounts are left out; test users never reach
 * the sheets it reads.
 *
 * A cell is empty until everyone who signed up that week has had its days in full, so a young week never reads as a
 * bad one, and empty when its days began before the app's saves were recorded, so a week nobody was watching never reads
 * as a week nobody came back. The sheet is optional, which is its off switch: with no `cohorts.csv` nothing is worked out.
 */

const DAY_MS = 86_400_000;
const WEEK_DAYS = 7;
/** The fewest people a count may name. Under it, the cell reads `<5`. */
export const MIN_COUNT = 5;
export const HIDDEN = `<${MIN_COUNT}`;
/** "Came back", as days after the sign-up day, both ends included (the Growth lead's definition, 2026-12-24). */
export const WEEK_2 = Object.freeze({ from: 8, to: 14 });
export const WEEK_4 = Object.freeze({ from: 22, to: 28 });
/** Sign-ups and activity both keep 400 days, so a week is counted only while every day of it is still held. */
export const COHORT_KEEP_DAYS = 400;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayText = (ms) => new Date(ms).toISOString().slice(0, 10);
const dayMs = (day) => (typeof day === "string" && DAY.test(day) ? Date.parse(`${day}T00:00:00Z`) : Number.NaN);

export const COHORT_SHEET = Object.freeze({
  file: "cohorts.csv",
  key: "id",
  date: "week",
  keepDays: COHORT_KEEP_DAYS,
  optional: true,
  // Worked out whole every run: a group nobody is in any more (a channel put right, an account now staff) leaves.
  derived: true,
  rows: "weekly sign-up cohorts",
  columns: [
    { name: "id", type: "text" },
    { name: "week", type: "date" },
    { name: "product", type: "text" },
    { name: "channel", type: "text" },
    // Text, not numbers: a count can read `<5`.
    { name: "signed_up", type: "text" },
    { name: "day1_active", type: "text" },
    { name: "week2_active", type: "text" },
    { name: "week2_percent", type: "number" },
    { name: "week4_active", type: "text" },
    { name: "week4_percent", type: "number" },
  ],
});

/** The Monday (UTC, ms) of the week `at` falls in. */
export function mondayOf(at) {
  const day = Math.floor(at / DAY_MS) * DAY_MS;
  return day - ((new Date(day).getUTCDay() + 6) % 7) * DAY_MS;
}

const shown = (count) => (count < MIN_COUNT ? HIDDEN : String(count));
const percent = (part, whole) => (part < MIN_COUNT || whole < MIN_COUNT ? "" : String(Math.round((part / whole) * 100)));

/**
 * The first day (UTC, ms) with the app's saves and AI clients' calls in it: before it only texts were known, some filled
 * in afterwards (`usage-source.md`, "What the first week could and could not fill"). Infinity when there is none.
 */
function recordedFrom(activity) {
  let first = Number.POSITIVE_INFINITY;
  for (const row of activity ?? []) {
    const at = String(row?.wrote) === "1" || String(row?.called) === "1" ? dayMs(row.day) : Number.NaN;
    if (at < first) first = at;
  }
  return first;
}

/**
 * One row per sign-up week, product and channel, from the whole of both sheets' rows. `channels` is the set of channels
 * a sign-up can name: anything else, a blank included, reads `unknown`.
 */
export function cohortRows({ signups, activity, now, channels }) {
  const recorded = recordedFrom(activity);
  const activeDays = new Map();
  for (const row of activity ?? []) {
    const at = dayMs(row?.day);
    if (String(row?.active) !== "1" || !Number.isFinite(at)) continue;
    const days = activeDays.get(row.person) ?? new Set();
    days.add(at);
    activeDays.set(row.person, days);
  }
  const cameBack = (person, joined, { from, to }) => {
    const days = activeDays.get(person);
    if (days === undefined) return false;
    for (let after = from; after <= to; after += 1) if (days.has(joined + after * DAY_MS)) return true;
    return false;
  };

  const groups = new Map();
  for (const row of signups ?? []) {
    const joined = dayMs(row?.day);
    if (!Number.isFinite(joined) || String(row.staff) === "1") continue;
    const week = mondayOf(joined);
    if (week < now - COHORT_KEEP_DAYS * DAY_MS) continue;
    const channel = channels.has(row.channel) ? row.channel : "unknown";
    const product = channel === "tex" ? "tex" : "context";
    const id = `${dayText(week)}:${product}:${channel}`;
    const group = groups.get(id) ?? { id, week, product, channel, people: 0, day1: 0, week2: 0, week4: 0 };
    group.people += 1;
    if (String(row.day1_active) === "1") group.day1 += 1;
    if (cameBack(row.person, joined, WEEK_2)) group.week2 += 1;
    if (cameBack(row.person, joined, WEEK_4)) group.week4 += 1;
    groups.set(id, group);
  }

  return [...groups.values()]
    .sort((a, b) => a.week - b.week || (a.id < b.id ? -1 : 1))
    .map((group) => {
      // The week's last sign-up day, then the days it is given, then the end of that day.
      const over = (days) => now >= group.week + (WEEK_DAYS + days) * DAY_MS;
      // The first of those days, the Monday's sign-ups', must be one whose activity was recorded.
      const known = (days) => group.week + days * DAY_MS >= recorded;
      const [day1, week2, week4] = [over(1) && known(0), over(WEEK_2.to) && known(WEEK_2.from), over(WEEK_4.to) && known(WEEK_4.from)];
      return {
        id: group.id,
        week: dayText(group.week),
        product: group.product,
        channel: group.channel,
        signed_up: over(0) ? shown(group.people) : "",
        day1_active: day1 ? shown(group.day1) : "",
        week2_active: week2 ? shown(group.week2) : "",
        week2_percent: week2 ? percent(group.week2, group.people) : "",
        week4_active: week4 ? shown(group.week4) : "",
        week4_percent: week4 ? percent(group.week4, group.people) : "",
      };
    });
}
