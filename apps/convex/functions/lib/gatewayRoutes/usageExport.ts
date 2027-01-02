/**
 * `POST /gateway/usage/export` — the gateway's hourly Context usage run asking what happened since `since`
 * (`functions/usagePeople.ts`, `lib/usagePeopleTimings.ts`). Gateway-only, like every `/gateway/` route.
 *
 * Answers ids, days, times, tool names and numbers: the person-days (already MACs), the accounts made and the
 * owners of personal workspaces that texted (account ids, for the gateway to MAC before anything is written), and
 * the call, connector call and reply timings (a connector call: its tool, action, cause code and whether it did its job, never a word of its answer), the app's own vitals (platform, kind, ms and a random session id: `functions/appVitals.ts`), the bug reports people sent (account ids and the reference they were told), and, when asked with `toolsSince`, Tex's tool calls and failures (a tool's name and two counts each: `lib/adminFns/texToolCallRows.ts`), and, when asked with `guestChats`, the weekly count of group-chat guests who start their own chat (a week and two counts, never a small one: `lib/guestOwnChats.ts`), and, when asked with `guestStretch`, the same over the three weeks from that Monday (the Monday and one count). Never a name, an address, a path or a word.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { json } from "../gatewayAuth";
import { firstDayOf, personDays } from "../adminFns/usageCounts";
import { dailyWrites } from "../dailyWrites";
import { usageTimings, type UsageTimings } from "../usagePeopleTimings";
import { MAX_EXPORT_DAYS, MAX_EXPORT_ROWS, type UsageExport } from "../../usagePeople";
import { MAX_VITAL_EXPORT_ROWS, VITALS_RETENTION_DAYS, type VitalsExport } from "../../appVitals";
import { vitalsSince as readVitals } from "../appVitalPoints";

const DAY_MS = 86_400_000;

export async function gatewayUsageExportHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const now = Date.now();
  const since = typeof body.since === "number" && Number.isFinite(body.since) ? Math.max(body.since, now - MAX_EXPORT_DAYS * DAY_MS) : now - 7 * DAY_MS;
  // Tex's tool calls only when the run asks: it asks once their sheet is there, from that sheet's newest row.
  const toolsSince = typeof body.toolsSince === "number" && Number.isFinite(body.toolsSince) ? body.toolsSince : undefined;
  const bugsSince = typeof body.bugsSince === "number" && Number.isFinite(body.bugsSince) ? Math.max(body.bugsSince, now - MAX_EXPORT_DAYS * DAY_MS) : since;
  // Calls are read back 14 days at most: the sheet keeps no more, and a busy fortnight stays under its rows.
  const callsSince = Math.max(since, now - 14 * DAY_MS);
  const vitalsSince = Math.max(since, now - VITALS_RETENTION_DAYS * DAY_MS);
  const analytics = {
    CLOUDFLARE_ANALYTICS_TOKEN: process.env.CLOUDFLARE_ANALYTICS_TOKEN,
    CLOUDFLARE_ANALYTICS_ACCOUNT_ID: process.env.CLOUDFLARE_ANALYTICS_ACCOUNT_ID,
    APP_ENV: process.env.APP_ENV,
  };
  const held: Promise<UsageExport> = ctx.runQuery(internal.functions.usagePeople.exportRows, { since, bugsSince, ...(toolsSince === undefined ? {} : { toolsSince }), ...(body.guestChats === true ? { guestChats: true } : {}), ...(typeof body.guestStretch === "string" ? { guestStretch: body.guestStretch.slice(0, 10) } : {}) });
  const [rows, vitals, timings, writes, people]: [UsageExport, VitalsExport, UsageTimings, Awaited<ReturnType<typeof dailyWrites>>, Awaited<ReturnType<typeof personDays>>] = await Promise.all([
    held,
    readVitals(analytics, vitalsSince, ctx.runQuery(internal.functions.appVitals.exportRows, { since: vitalsSince }), MAX_VITAL_EXPORT_ROWS),
    usageTimings(analytics, callsSince, fetch, body.performance === true ? now : undefined),
    body.dailyWrites === true ? dailyWrites(analytics, now) : null,
    // The days before 2027-01-02 are rows; since then the gateway's own points (`lib/adminFns/usageCounts.ts`). Refused,
    // the whole export is: every sheet counts active people, the run writes nothing, and the next one reads back.
    personDays(analytics, firstDayOf(since), held.then((out) => out.activity), MAX_EXPORT_ROWS),
  ]);
  // `cut` is any list's, `listsCut` any but the guest count's: only those are read on from where they stopped.
  const listsCut = rows.cut || vitals.cut || people.cut;
  return json({ ...rows, activity: people.activity, ...(writes ? { dailyWrites: writes } : {}), ...(timings.performance ? { performance: timings.performance } : {}), cut: listsCut || rows.guestChatsCut === true, ...(rows.guestChatsCut === undefined ? {} : { listsCut }), vitals: vitals.vitals, calls: timings.calls.filter((call) => call.at >= callsSince), connectors: timings.connectors.filter((c) => c.at >= callsSince), replies: timings.replies, timingsError: timings.error });
}
