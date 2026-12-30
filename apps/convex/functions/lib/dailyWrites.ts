/** Cloudflare Analytics, not the billing meter. No namespace filter or identifier in the output. */
import type { TimingsEnv } from "./usagePeopleTimings";

const QUERY = `query($a:String!,$s:Time!,$e:Time!){viewer{accounts(filter:{accountTag:$a}){
  durableObjectsPeriodicGroups(limit:8,filter:{datetime_geq:$s,datetime_lt:$e}){dimensions{date} sum{rowsWritten rowsRead}}
}}}`;
const DAY = 86400000;

/** Re-read seven completed UTC days so delayed and revised counts replace their own day. */
export async function dailyWrites(env: TimingsEnv, now: number, request: typeof fetch = fetch) {
  const a = env.CLOUDFLARE_ANALYTICS_ACCOUNT_ID?.trim();
  const token = env.CLOUDFLARE_ANALYTICS_TOKEN?.trim();
  if (!a || !/^[a-f0-9]{32}$/.test(a) || !token || /^(preview|staging)$/i.test(env.APP_ENV?.trim() ?? "")) return null;
  const end = Math.floor(now / DAY) * DAY;
  const s = new Date(end - 7 * DAY).toISOString();
  const e = new Date(end).toISOString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await request("https://api.cloudflare.com/client/v4/graphql", {
      method: "POST",
      redirect: "error",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: QUERY, variables: { a, s, e } }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const text = await response.text();
    if (text.length > 16384) return null;
    const report = JSON.parse(text);
    const accounts = report?.data?.viewer?.accounts;
    if ((report.errors != null && (!Array.isArray(report.errors) || report.errors.length)) || !Array.isArray(accounts) || accounts.length !== 1) return null;
    const groups = accounts[0]?.durableObjectsPeriodicGroups;
    if (!Array.isArray(groups) || !groups.length || groups.length > 7) return null;
    const days = new Map<string, { writes: number; reads: number }>();
    for (const group of groups) {
      const day = group?.dimensions?.date;
      const writes = group?.sum?.rowsWritten;
      const reads = group?.sum?.rowsRead;
      if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) || days.has(day) ||
          new Date(day).toISOString().slice(0, 10) !== day || day < s.slice(0, 10) || day >= e.slice(0, 10) ||
          !Number.isSafeInteger(writes) || writes < 0 || !Number.isSafeInteger(reads) || reads < 0) return null;
      days.set(day, { writes, reads });
    }
    return { rows: [...days.keys()].sort().map((day) => ({ day, ...days.get(day)! })) };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
