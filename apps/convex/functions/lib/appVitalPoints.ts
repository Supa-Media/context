/**
 * The app's own vitals, read back from Analytics Engine, where the gateway writes them (`app_vitals`,
 * `apps/mcp/src/observability/appTimings.js`; since 2027-01-02, SUPA-93), joined with the rows an installed app from
 * before that still reports to `functions/appVitals.ts`.
 *
 * One of each kind per launch, the earliest: the app sends a launch again when the answer to it is lost. A deployment
 * with no analytics token (self-hosting, a preview) has its rows alone; one that has a token and is refused is an error,
 * so the run writes nothing and the next one reads back.
 */

import type { VitalsExport } from "../appVitals";
import { ask, COUNT_ROWS } from "./adminFns/usageCounts";
import type { Fetcher, TexStatsEnv } from "./adminFns/texStats";

type Vital = VitalsExport["vitals"][number];

const SESSION = /^[0-9a-f]{16}$/;
const PLATFORMS = new Set(["web", "desktop", "ios", "android"]);
const TIMED = new Map([["start", true], ["load", true], ["session", false], ["error", false]]);

const query = (table: string, since: number) =>
  `SELECT index1 AS session, blob1 AS kind, blob2 AS platform, min(toUnixTimestamp(timestamp)) AS at, min(double2) AS ms FROM ${table} ` +
  `WHERE timestamp >= toDateTime(${Math.floor(Math.max(0, since) / 1000)}) GROUP BY session, kind, platform ORDER BY at LIMIT ${COUNT_ROWS} FORMAT JSON`;

/** Every vital since `since` (ms), oldest first, at most `most`. */
export async function vitalsSince(
  env: TexStatsEnv,
  since: number,
  held: VitalsExport | Promise<VitalsExport>,
  most: number,
  fetchImpl: Fetcher = globalThis.fetch,
): Promise<VitalsExport> {
  const points = (await ask(env, "app_vitals", (table) => query(table, since), fetchImpl)) ?? [];
  const rows = await held;
  const joined = new Map<string, Vital>();
  const keep = (vital: Vital) => {
    const key = `${vital.session}:${vital.kind}`;
    const was = joined.get(key);
    if (was === undefined || vital.at < was.at) joined.set(key, vital);
  };
  for (const vital of rows.vitals) keep(vital);
  for (const { session, kind, platform, at: seconds, ms: taken } of points) {
    const timed = TIMED.get(String(kind));
    const at = Number(seconds) * 1000;
    const ms = Number(taken);
    if (timed === undefined || !SESSION.test(String(session)) || !PLATFORMS.has(String(platform)) || !Number.isFinite(at) || at <= 0) continue;
    if (timed && !(Number.isFinite(ms) && ms >= 0)) continue;
    keep({ at, platform: String(platform), kind: String(kind), ms: timed ? Math.round(ms) : null, session: String(session) });
  }
  const vitals = [...joined.values()].sort((a, b) => a.at - b.at);
  return { vitals: vitals.slice(0, most), cut: rows.cut || points.length >= COUNT_ROWS || vitals.length > most };
}
