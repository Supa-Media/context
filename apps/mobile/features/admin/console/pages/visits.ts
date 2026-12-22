/**
 * The Usage page's sections on visits (Dev, 2026-12-22): when people visit, where they come from, and who they are.
 * The figures are `visitsData.ts`; the approved mockup's copy and classes are kept as they are.
 */
import type { UsageAudience } from "@context/convex/functions/lib/adminFns/usageAnalyticsShape";
import { graph } from "../graph";
import { esc, panel, seg } from "../kit";
import { S, WIN } from "../state";
import { audienceSite, recordedSince, sourceRows, visitTimes, VISIT_SITES, type VisitTimes } from "./visitsData";

const empty = (text: string) => `<div class="empty">${esc(text)}</div>`;

function busiest({ hour, day }: VisitTimes["busiest"]): string {
  const parts = [hour && `around <b>${esc(hour)}</b>`, day && `on <b>${esc(day)}</b>`].filter(Boolean);
  return parts.length ? `<p class="busy">Busiest ${parts.join(" and ")}.</p>` : "";
}

function when(times: VisitTimes | null): string {
  if (times === null) return empty(`No visits in these ${WIN[S.d]}.`);
  const { hours, days } = times;
  const byHour = graph("g-hours", "Visits by hour, Eastern Time", hours.points, hours);
  if (days === null) return busiest(times.busiest) + byHour;
  const byDay = graph("g-days", days.average ? "Average visits by weekday, Eastern Time" : "Visits by day, Eastern Time", days.points, { peak: days.peak });
  return (
    busiest(times.busiest) +
    `<div class="graphs"><div><div class="gl">By hour, all ${WIN[S.d]}</div>${byHour}</div>` +
    `<div><div class="gl">${days.average ? "Average by weekday" : "By day"}</div>${byDay}</div></div>`
  );
}

/** `waiting` stands in for all three until there are figures: loading, or why there are none. */
export function visitSections(audience: UsageAudience | null | undefined, waiting: string | null): string {
  const site = audience ? audienceSite(audience, S.f.site ?? "both") : undefined;
  let bodies: [string, string, string];
  let since: string | null = null;
  if (!audience || !site) {
    const body = waiting ?? empty("PostHog could not count these visits. Try again in a minute.");
    bodies = [body, body, body];
  } else {
    since = recordedSince(audience);
    const sources = sourceRows(site)
      .map((r) => `<div class="r"><span>${esc(r.label)}</span><span class="tr"><span class="bb" style="width:${r.width}%"></span></span><span class="t">${r.visits} · ${r.pct}%</span></div>`)
      .join("");
    const row = (name: string, sub: string, visits: number, unique: number | null) =>
      `<tr><td class="wrap">${name}<span class="sub">${sub}</span></td><td class="r">${visits.toLocaleString("en-US")}</td><td class="r">${unique === null ? "—" : unique.toLocaleString("en-US")}</td></tr>`;
    // Leaves by itself once the whole window is after recording began.
    const partial = since
      ? `Before ${esc(since)}, scrolls and known bots were not recorded, so more visits count as unclear.`
      : audience.since === null
        ? "Scrolls and known bots are not recorded yet, so more visits count as unclear."
        : "";
    const missing = since
      ? `Before ${esc(since)}, scrolls were not recorded, so some visits are missing here.`
      : audience.since === null
        ? "Scrolls are not recorded yet, so some visits are missing here."
        : "";
    bodies = [
      when(visitTimes(audience, site, S.d)) + (missing && `<p class="foot">${missing}</p>`),
      sources ? `<div class="fun">${sources}</div>` : empty(audience.since === null ? "No sources recorded yet." : `No visits in these ${WIN[S.d]}.`),
      `<table><tr><th aria-label="Who"></th><th class="r">Visits</th><th class="r">Unique</th></tr>` +
        row("Likely people", "Not signed in; scrolled, tapped or typed", site.people.visits, site.people.unique) +
        row("Signed in", "Includes our team", site.signedIn.visits, site.signedIn.unique) +
        row("Unclear", "Left without scrolling, tapping or typing. May be bots", site.unclear.visits, site.unclear.unique) +
        row("Known bots", "Left out of every other count", site.bots, null) +
        `</table><p class="foot">Unique counts browsers until someone signs in, so a phone and a laptop count as two.</p>` +
        (partial && `<p class="foot">${partial}</p>`),
    ];
  }
  return (
    `<div class="tools sites">${seg("Site", VISIT_SITES.map(([value, label]) => [value, label]), S.f.site ?? "both", "site")}</div>` +
    panel("u-when", "When people visit", "likely people, Eastern Time", bodies[0]) +
    `<div class="grid2 pair">` +
    panel("u-src", "Where visits come from", since ? `likely people, since ${esc(since)}` : "likely people", bodies[1]) +
    panel("u-who", "Who’s visiting", "", bodies[2]) +
    `</div>`
  );
}
