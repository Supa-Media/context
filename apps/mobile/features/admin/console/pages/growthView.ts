/**
 * The Growth page's words and drawing (SUPA-364), as pure functions over what the page read: three numbers, four
 * panels, and one list of people to follow up with. The approved mockup and the design lead's list, which wins over it,
 * are in `projects/growth-page-redesign/` in @supa. The reads are in `GrowthPage.web.tsx`; what each count means is in
 * `apps/convex/functions/lib/adminFns/growthTotals.ts`.
 *
 * A number that is loading reads "—" or "Loading…", one that can't be known says why in words, and neither is ever a 0.
 */
import type { FunctionReturnType } from "convex/server";
import type { api } from "@context/convex/_generated/api";
import { bars, esc, kpi, panel } from "../kit";

export type GrowthTotals = NonNullable<FunctionReturnType<typeof api.functions.consolePeopleActivity.peopleActivity>["totals"]>;

/** One read: loading, failed, or here. Each panel is drawn from its own, so one failing leaves the others up. */
export type Read<T> = { is: "loading" } | { is: "failed" } | { is: "here"; value: T };

export type StepCount = { step: string; count: number; isFloor?: boolean };

/** One account, as the People page's list gives it; only what the follow-up list reads. */
export type Account = {
  id: string;
  name: string | null;
  handle: string | null;
  emails: string[];
  phone: string | null;
  textingPhones: string[];
  joinedAt: number;
  from: "waitlist" | "friend" | "ad" | "staff" | "direct";
  leftOut: boolean;
};
export type LastActive = { userId: string; lastAt: number };
/** Null: who was active could not be read, so nobody can be called quiet. */
export type People = { accounts: Account[]; active: { people: LastActive[]; from: string; wholeFrom: string } | null };

export type GrowthView = {
  totals: Read<GrowthTotals>;
  steps: Read<StepCount[]>;
  people: Read<People>;
  /** Follow-up rows on screen. */
  shown: number;
  retry: (what: "totals" | "steps" | "people") => void;
  showMore: () => void;
};

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** Not seen for this long, somebody has stopped (the console's rule since the first Growth page). */
export const AWAY_MS = 100 * HOUR;
/** Rows before "Show all", and how many come at a time in a long list. */
export const FIRST_ROWS = 5;
export const ROW_GROUP = 50;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-07" as "Dec 7". */
export function dayWords(day: string): string {
  const [, month, date] = day.split("-").map(Number);
  return `${MONTHS[(month ?? 1) - 1]} ${date}`;
}

/** "Dec 17 to 23", or "Nov 30 to Dec 6" across a month's end. */
export function rangeWords(from: string, to: string): string {
  return from.slice(0, 7) === to.slice(0, 7) ? `${dayWords(from)} to ${Number(to.slice(8))}` : `${dayWords(from)} to ${dayWords(to)}`;
}

const num = (n: number) => n.toLocaleString("en-US");
const people = (n: number) => (n === 1 ? "1 new person" : `${num(n)} new people`);
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);
const LOADING = `<div class="empty">Loading…</div>`;
const failed = (what: "totals" | "steps" | "people", words: string) =>
  `<div class="empty" role="alert">${words} <button class="link tap" data-act="retry" data-id="${what}">Try again</button></div>`;
const draw = <T,>(read: Read<T> | undefined, what: "totals" | "steps" | "people", words: string, body: (value: T) => string) =>
  read === undefined || read.is === "loading" ? LOADING : read.is === "failed" ? failed(what, words) : body(read.value);

function tiles(read: Read<GrowthTotals> | undefined): string {
  const labels = ["New people", "Active on their first day", "Came back"] as const;
  if (read?.is !== "here") {
    const why = read?.is === "failed" ? "couldn't be read" : "";
    return labels.map((label) => kpi(label, "—", why)).join("");
  }
  const { week } = read.value;
  const none = "No sign-ups in these 7 days.";
  const unread = "can't be read right now";
  const percent = (part: { count: number; of: number }) => `${Math.round((part.count / part.of) * 100)}%`;
  const first = week.firstDay;
  const back = week.cameBack;
  const beforeFirst = first !== null && week.firstDayBefore !== null && week.firstDayBefore.of > 0 ? ` · ${percent(week.firstDayBefore)} the week before` : "";
  const beforeBack = week.cameBackBefore === null ? "" : ` · ${num(week.cameBackBefore.count)} the week before`;
  return (
    kpi(labels[0], num(week.people), `${week.people === 0 ? none : `signed up ${rangeWords(week.from, week.to)} ·`} ${num(week.before)} the week before`) +
    // Its own 7 days, one behind the other two, so it always says which.
    (first === null
      ? kpi(labels[1], "—", unread)
      : first.of === 0
        ? kpi(labels[1], "—", `No sign-ups ${rangeWords(first.from, first.to)}.`)
        : kpi(labels[1], percent(first), `${num(first.count)} of the ${people(first.of)} from ${rangeWords(first.from, first.to)}${beforeFirst}`)) +
    (back === null ? kpi(labels[2], "—", unread) : kpi(labels[2], num(back.count), `of the ${num(back.of)} ${back.of === 1 ? "person" : "people"} active ${rangeWords(week.from, week.to)}${beforeBack}`))
  );
}

function growing({ weeks }: GrowthTotals): string {
  return bars(
    weeks.map((w) => w.people),
    { h: 150, fmt: num, labels: weeks.map((w) => dayWords(w.from)), hot: weeks.length - 1, name: `New people each week: ${weeks.map((w) => `${rangeWords(w.from, w.to)}, ${num(w.people)}`).join("; ")}` },
  );
}

function sources({ sources: s }: GrowthTotals): string {
  if (s.people === 0) return `<div class="empty">No sign-ups in these days.</div>`;
  const rows: [string, number][] = [
    ["Texted Tex", s.tex],
    ["Direct to the site", s.direct],
    ["Not recorded", s.unknown],
    ["Other", s.other],
    ["Invited", s.invited],
    ["Search, AI, social", s.found],
  ];
  rows.sort((a, b) => b[1] - a[1]);
  const top = rows[0]![1];
  return `<div class="fun">${rows
    .map(([label, n], i) => `<div class="r"><span>${label}</span><span class="tr"><span class="bb${i === 0 ? " hot" : ""}" style="width:${(n / top) * 100}%"></span></span><span class="t">${num(n)}</span></div>`)
    .join("")}</div>`;
}

const CELL_WORDS = { under: "Under 5", early: "Too early", gone: "Not kept", unread: "Can't read" } as const;

/** Nobody signed up that week, so there is nobody to count. */
const NOBODY = `<td class="r quiet">—</td>`;

function stay({ stay: weeks }: GrowthTotals): string {
  type Cell = GrowthTotals["stay"][number]["firstDay"];
  const cell = (c: Cell) => (c.is === "count" ? `<td class="r">${num(c.count)}</td>` : `<td class="r${c.is === "under" ? "" : " quiet"}">${CELL_WORDS[c.is]}</td>`);
  return `<div class="tbl"><table class="stay"><thead><tr><th>Signed up</th><th class="r">People</th><th class="r">First day</th><th class="r">Second week</th></tr></thead><tbody>${weeks
    .map((w) => `<tr><td>${rangeWords(w.from, w.to)}</td><td class="r">${num(w.people)}</td>${w.people === 0 ? `${NOBODY}${NOBODY}` : `${cell(w.firstDay)}${cell(w.secondWeek)}`}</tr>`)
    .join("")}</tbody></table></div>`;
}

const STEP_LABELS: Record<string, string> = {
  "signed-up": "Signed up",
  "texted-tex": "Linked a phone to Tex",
  "connected-a-client": "Connected Claude, ChatGPT or another AI",
  "in-a-shared-workspace": "Joined a shared workspace",
};

/** Each step against everyone with an account, counted on its own and never against the step above. */
function stops(steps: StepCount[]): string {
  const all = steps.find((s) => s.step === "signed-up");
  if (all === undefined || all.count === 0) return `<div class="empty">Nobody has an account yet.</div>`;
  return `<div class="fun stops">${steps
    .filter((s) => STEP_LABELS[s.step] !== undefined)
    .map((s) => {
      // With a count that is only a floor, how many haven't isn't known.
      const rest = s === all || s.isFloor || all.isFloor ? "" : ` <span class="sub">· ${num(all.count - s.count)} haven't</span>`;
      return `<div class="st"><div class="lb"><b>${STEP_LABELS[s.step]}</b><span class="t">${num(s.count)}${s.isFloor ? "+" : ""}${rest}</span></div><span class="tr"><span class="bb hot" style="width:${(s.count / all.count) * 100}%"></span></span></div>`;
    })
    .join("")}</div>`;
}

/** The reasons, in the order they are tried. */
export const WHY = {
  never: "Signed up, then never texted Tex or wrote a note",
  firstDay: "Active on the first day, not seen since",
  stopped: "Used it for longer, then stopped",
  silent: "No activity in the last 30 days",
  noPhone: "No phone linked, so can't text Tex",
} as const;

/** A read stopped at its limit, so the oldest of the 30 days aren't all here. */
const wasCut = (active: NonNullable<People["active"]>) => active.wholeFrom > active.from;

export type FollowUp = { account: Account; why: string };

/**
 * Who to follow up with: one row a person, newest first, with the first reason that fits. Somebody still in their first
 * day (the sign-up day and the day after, UTC) has had no chance yet, so silence is no reason until it is over.
 */
export function followUps({ accounts, active }: People, now: number): FollowUp[] {
  const last = new Map(active?.people.map((p) => [p.userId, p.lastAt]));
  const why = (a: Account): string | null => {
    const firstDayEnds = (Math.floor(a.joinedAt / DAY) + 2) * DAY;
    const seen = last.get(a.id);
    if (active !== null && now >= firstDayEnds) {
      // The first two need the sign-up day and every day since: not an account older than what is kept (30 days), nor
      // one from before a read stopped at its limit.
      const whole = dayOf(a.joinedAt) >= active.wholeFrom;
      if (seen === undefined && whole) return WHY.never;
      // Silent for all 30 days, which takes having read all 30: cut short, an earlier text could have been missed.
      if (seen === undefined && !wasCut(active)) return WHY.silent;
      if (seen !== undefined && seen < now - AWAY_MS && (whole || seen >= firstDayEnds)) {
        const days = Math.floor((now - seen) / DAY);
        return seen < firstDayEnds ? WHY.firstDay : `${WHY.stopped} ${days} days ago`;
      }
    }
    return a.textingPhones.length === 0 ? WHY.noPhone : null;
  };
  return accounts
    .filter((a) => !a.leftOut)
    .sort((a, b) => b.joinedAt - a.joinedAt)
    .flatMap((account) => {
      const reason = why(account);
      return reason === null ? [] : [{ account, why: reason }];
    });
}

/** Name, else @handle, else the first address, else the phone. */
const nameOf = (a: Account) => a.name || (a.handle ? `@${a.handle}` : a.emails[0] || a.phone || "No name");
/**
 * `direct` on an account only means nothing else is known, and most of them texted Tex. A dash, because "Not recorded" is
 * the sources panel's word for a different count.
 */
const CAME_FROM: Record<Account["from"], string> = { waitlist: "Waitlist", friend: "Invited", ad: "Ad", staff: "Added by us", direct: "—" };

function follow(value: People, shown: number, now: number): string {
  const rows = followUps(value, now);
  // Without activity only the missing phones are known, and a list that short would read as good news.
  const note =
    value.active === null
      ? failed("people", "We can't read who has been active right now, so this lists only people with no phone linked.")
      : wasCut(value.active)
        ? `<div class="banner"><span class="tx">There was more activity than one read takes, so some people may be missing here.</span></div>`
        : "";
  if (rows.length === 0) return note || `<div class="empty">Nobody to follow up with.</div>`;
  const next = rows.length - shown;
  const more = next <= 0 ? "" : rows.length <= ROW_GROUP ? `Show all ${num(rows.length)}` : `Show ${Math.min(ROW_GROUP, next)} more of ${num(rows.length)}`;
  return (
    note +
    `<div class="tbl"><table class="follow"><thead><tr><th>Person</th><th>Why</th><th>Came from</th><th class="r">Signed up</th></tr></thead><tbody>${rows
      .slice(0, shown)
      .map(({ account: a, why }) => {
        const name = esc(nameOf(a));
        return `<tr><td class="who1"><button class="link tap" data-act="person" data-id="${esc(a.id)}" title="${name}">${name}</button></td><td class="why">${esc(why)}</td><td class="src">${CAME_FROM[a.from]}</td><td class="r on">${dayWords(dayOf(a.joinedAt))}</td></tr>`;
      })
      .join("")}</tbody></table></div>` +
    (more ? `<button class="link tap" data-act="more">${more}</button>` : "")
  );
}

export function renderGrowth(d: GrowthView | undefined, now = Date.now()): string {
  const totals = d?.totals;
  const t = totals?.is === "here" ? totals.value : null;
  const wrong = "This couldn't be read.";
  const cut = t?.cut ? `<div class="banner"><span class="tx"><b>There was more than one read takes</b>, so these numbers may be low.</span></div>` : "";
  return (
    `<div class="gr">${cut}<div class="kpis">${tiles(totals)}</div>` +
    `<div class="two">` +
    panel("gr-weeks", "Are we growing?", "New people each finished week, Monday to Sunday", draw(totals, "totals", wrong, growing)) +
    panel("gr-from", "Where do they come from?", t ? `${people(t.sources.people)}, ${rangeWords(t.sources.from, t.sources.to)}` : "", draw(totals, "totals", wrong, sources)) +
    panel("gr-stay", "Do they stay?", "Each week's new people, and how many were active", draw(totals, "totals", wrong, stay)) +
    panel("gr-stop", "Where do they stop?", "Everyone who has an account", draw(d?.steps, "steps", wrong, stops)) +
    `</div>` +
    panel("gr-follow", "Who to follow up with", "One row per person, newest first", draw(d?.people, "people", wrong, (value) => follow(value, d?.shown ?? FIRST_ROWS, now))) +
    `<p class="foot">Our team and test accounts are left out.</p></div>`
  );
}
