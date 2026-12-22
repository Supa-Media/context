/**
 * Active people: who was active in the console's window, with a switch that leaves staff out (Sayo through Billy,
 * 2026-12-08, SUPA-188). Left out, the count is the scorecard's Active humans (non-staff) for the same days; the
 * server's answer is `consolePeopleActivity.peopleActivity` with `window` (`lib/adminFns/activePeople.ts`).
 *
 * Handles, days and counts only. The window is the shell's; 90 days is served as 30, because texts are kept 30 days.
 * Active days and the range are UTC days, as the scorecard counts them. Today and Yesterday are the reader's own: read
 * in UTC, everyone here turned "Yesterday" at 7 PM in New York (Sayo, 2026-12-13 and 12-14).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@context/convex/_generated/api";
import { esc, kpi, panel, pill, seg } from "../kit";
import { S, setF } from "../state";
import type { ConsolePage } from "../types";

type Answer = FunctionReturnType<typeof api.functions.consolePeopleActivity.peopleActivity>;
export type ActiveAnswer = NonNullable<Answer["active"]>;
export type ActiveData = { answer: ActiveAnswer | undefined; notesError: string | null; failed: boolean; asked: number };

const MAX_DAYS = 30;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** How long an answer stands while the page is on screen, and the least time between two reads. */
const REFRESH_MS = 2 * 60_000;
const REFRESH_GAP_MS = 20_000;
const LOADING = '<div class="empty">Loading…</div>';

/** The window the console shows, in days: 1, 7, 30 or 90. */
const windowDays = () => (["1", "7", "30", "90"].includes(S.d) ? Number(S.d) : 30);
/** Whether staff are left out: on unless the address says `who-all`. */
const leaveOut = () => S.f.who !== "all";

function useData(): ActiveData {
  const read = useAction(api.functions.consolePeopleActivity.peopleActivity);
  const readRef = useRef(read);
  readRef.current = read;
  // A UTC day can start in the reader's evening, so one day is asked as two and cut to the reader's own today.
  const asked = Math.max(2, Math.min(MAX_DAYS, windowDays()));
  const [state, setState] = useState<{ asked: number; answer?: ActiveAnswer; notesError: string | null; failed: boolean } | undefined>();
  useEffect(() => {
    let live = true;
    let at = 0;
    const load = () => {
      at = Date.now();
      readRef.current({ window: asked }).then(
        (value) => live && setState({ asked, answer: value.active, notesError: value.notesError, failed: value.active === undefined }),
        // A refresh that failed leaves the answer already on screen; only a first read that failed says so.
        () => live && setState((now) => (now?.asked === asked && now.answer !== undefined ? now : { asked, notesError: null, failed: true })),
      );
    };
    const again = () => {
      if (document.visibilityState === "visible" && Date.now() - at >= REFRESH_GAP_MS) load();
    };
    load();
    const timer = setInterval(again, REFRESH_MS);
    document.addEventListener("visibilitychange", again);
    window.addEventListener("focus", again);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("focus", again);
    };
  }, [asked]);
  const current = state?.asked === asked ? state : undefined;
  // Stable between renders: the shell calls `onData` whenever this object changes.
  return useMemo(
    () => ({ answer: current?.answer, notesError: current?.notesError ?? null, failed: current?.failed ?? false, asked }),
    [current, asked],
  );
}

/** "2026-12-07" as "Dec 7". */
function dayWords(day: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return m === null ? day : `${MONTHS[Number(m[2]) - 1] ?? m[2]} ${Number(m[3])}`;
}

/** The start of the reader's own day, `back` days ago. */
function dayStart(now: number, back = 0) {
  const day = new Date(now);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() - back).getTime();
}

/** Today, Yesterday, or "Dec 7", by the reader's own clock. */
function lastWords(at: number, now: number) {
  if (at >= dayStart(now)) return "Today";
  if (at >= dayStart(now, 1)) return "Yesterday";
  const day = new Date(at);
  return `${MONTHS[day.getMonth()]} ${day.getDate()}`;
}

export function renderActive(d: ActiveData | undefined, now = Date.now()): string {
  const oneDay = windowDays() === 1;
  const out = leaveOut();
  const answer = d?.answer;
  const banners: string[] = [];
  if (windowDays() > MAX_DAYS) banners.push(`<div class="banner"><span class="tx">Texts are kept 30 days, so this shows the last 30.</span></div>`);
  if (d?.failed) banners.push(`<div class="banner"><span class="tx"><b>This list couldn't be read.</b> Reload to try again.</span></div>`);
  if (d?.notesError) banners.push(`<div class="banner"><span class="tx"><b>Notes couldn't be read.</b> This counts texts to Tex only, so it may sit below Active humans.</span></div>`);
  if (answer?.truncated) banners.push(`<div class="banner"><span class="tx"><b>This list was cut short</b>, so the counts may be low. A shorter window shows everyone.</span></div>`);

  if (answer === undefined) {
    return (
      banners.join("") +
      `<div class="kpis">${kpi("Active people", "—")}${kpi("Active today", "—")}${kpi("On 2+ days", "—")}</div>` +
      panel("ac-who", "Who was active", "", d?.failed ? '<div class="empty">Couldn\'t be read.</div>' : LOADING, seg("Who counts", [["all", "Everyone"], ["out", "Leave out staff"]], out ? "out" : "all", "who"))
    );
  }

  const isToday = (p: ActiveAnswer["people"][number]) => p.lastAt >= dayStart(now);
  const everyone = oneDay ? answer.people.filter(isToday).map((p) => ({ ...p, activeDays: 1 })) : answer.people;
  const outside = everyone.filter((p) => !p.staff);
  const shown = out ? outside : everyone;
  const today = shown.filter(isToday).length;
  const twice = shown.filter((p) => p.activeDays >= 2).length;
  const n = oneDay ? 1 : answer.days;
  const headline = out ? (n === 7 ? "matches Active humans" : "Active humans reads 7 days") : "staff included";
  const range = oneDay ? "Today" : `${dayWords(answer.from)} – ${dayWords(answer.to)} UTC`;
  const span = n === 1 ? "today" : `in the last ${n} days`;

  const row = (p: ActiveAnswer["people"][number]) =>
    `<tr><td><span class="who">${p.handle ? `<span class="nm">@${esc(p.handle)}</span>` : '<span class="sub">no handle</span>'}${p.staff && !out ? " " + pill("staff") : ""}</span></td><td>${esc(lastWords(p.lastAt, now))}</td><td class="hp"><span class="dbar"><i style="width:${Math.round((p.activeDays / n) * 100)}%"></i></span></td><td class="r">${p.activeDays} <span class="sub">of ${n}</span></td></tr>`;
  const body = shown.length
    ? `<div class="tbl"><table><tr><th>Person</th><th>Last active</th><th class="hp"></th><th class="r" title="Days they texted Tex or wrote a note">Active days ↓</th></tr>${shown.map(row).join("")}</table></div>`
    : `<div class="empty">${esc(out ? `Nobody outside staff was active ${span}.` : `Nobody was active ${span}.`)}</div>`;

  return (
    banners.join("") +
    `<div class="kpis">${kpi("Active people", shown.length, esc(headline))}${kpi("Active today", today, "so far")}${kpi("On 2+ days", twice, `of ${shown.length} active`)}</div>` +
    panel(
      "ac-who",
      "Who was active",
      esc(range),
      body,
      seg("Who counts", [["all", "Everyone", everyone.length], ["out", "Leave out staff", outside.length]], out ? "out" : "all", "who"),
    ) +
    '<div class="sub" style="margin-top:10px">Active means they texted Tex or wrote a note in Context. Active days are counted in UTC; today and yesterday are yours. Handles and dates only.</div>'
  );
}

export const activePage: ConsolePage<ActiveData> = {
  key: "active",
  filters: { who: "out" },
  windowed: true,
  useData,
  render: renderActive,
  acts: {
    who: (el) => setF("who", el.dataset.v === "all" ? "all" : "out"),
  },
};
